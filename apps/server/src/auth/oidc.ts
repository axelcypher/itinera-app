import * as client from 'openid-client';
import type { OidcConfig } from '../config';
import type { IdentityRef } from './store';

/** How long a sign-in at the provider may take, from the button back to the app. */
export const OIDC_LOGIN_TTL_MS = 10 * 60 * 1000;
/** Pending sign-ins kept at once; beyond it the oldest go first (a flood of starts must not grow memory). */
const MAX_PENDING = 1000;
/** Seconds for every request to the provider: discovery, keys, token, userinfo. */
const TIMEOUT_SECONDS = 10;

/** What a sign-in needs to remember between the redirect to the provider and the way back. */
export interface PendingLogin {
  state: string;
  /** The browser it was started in: the value of its transaction cookie. */
  browser: string;
  nonce: string;
  codeVerifier: string;
  /** A same-origin path, checked before it was stored. */
  returnTo: string;
  /** Set when a signed-in user links their provider account: the identity goes to this account, nobody signs in. */
  linkUserId: string | null;
  expiresAt: number;
}

/** The person as the provider vouched for them in a verified ID token (and its userinfo). */
export interface OidcIdentity extends IdentityRef {
  emailVerified: boolean;
  name: string | null;
  /** Null when the provider sent no `groups` claim. */
  groups: string[] | null;
}

/** `unavailable`: the provider could not be reached; `failed`: its answer did not hold up. */
export class OidcError extends Error {
  constructor(
    readonly reason: 'unavailable' | 'failed',
    readonly original: unknown,
  ) {
    super(reason === 'unavailable' ? 'OIDC provider unavailable' : 'OIDC sign-in failed');
  }
}

/**
 * What may go into the log about a library error: its type, code and fixed message. Never the error itself:
 * its cause can hold the ID token's claims, the expected nonce or the provider's response.
 */
export function describeOidcError(error: unknown): Record<string, string | undefined> {
  if (!(error instanceof Error)) return { type: typeof error };
  const coded = error as Error & { code?: unknown; error?: unknown };
  return {
    type: error.name,
    code: typeof coded.code === 'string' ? coded.code : undefined,
    message: error.message,
    // The OAuth error code of a provider's error response (invalid_grant, …), never its description.
    error: typeof coded.error === 'string' ? coded.error : undefined,
    detail: error.cause instanceof Error ? error.cause.message : undefined,
  };
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/**
 * Authorization Code flow with PKCE (S256), state and nonce against a discovered provider. openid-client
 * checks the ID token's signature (against the provider's JWKS), issuer, audience, expiry and nonce.
 */
export class OidcClient {
  private configuration: Promise<client.Configuration> | null = null;
  private readonly pending = new Map<string, PendingLogin>();

  constructor(
    private readonly config: OidcConfig,
    /** Replaces fetch for every request to the provider (tests). */
    private readonly fetchImpl?: client.CustomFetch,
  ) {}

  get name(): string {
    return this.config.name;
  }

  /** Discovered once and then kept; a failed attempt is retried by the next sign-in instead of being cached. */
  discover(): Promise<client.Configuration> {
    this.configuration ??= client
      .discovery(
        new URL(this.config.issuer),
        this.config.clientId,
        this.config.clientSecret ?? undefined,
        this.config.clientSecret ? undefined : client.None(),
        {
          timeout: TIMEOUT_SECONDS,
          // Without it the library trusts an ID token from the token endpoint on TLS alone (OIDC Core 3.1.3.7);
          // with it, the signature is checked against the provider's JWKS as well.
          execute: [client.enableNonRepudiationChecks],
          ...(this.fetchImpl ? { [client.customFetch]: this.fetchImpl } : {}),
        },
      )
      .catch((error: unknown) => {
        this.configuration = null;
        throw new OidcError('unavailable', error);
      });
    return this.configuration;
  }

  /** The provider's sign-in page for a new pending login of this browser (or a link to `linkUserId`'s account). */
  async start(browser: string, returnTo: string, linkUserId: string | null = null): Promise<URL> {
    const configuration = await this.discover();
    const login: PendingLogin = {
      state: client.randomState(),
      browser,
      nonce: client.randomNonce(),
      codeVerifier: client.randomPKCECodeVerifier(),
      returnTo,
      linkUserId,
      expiresAt: Date.now() + OIDC_LOGIN_TTL_MS,
    };
    this.remember(login);
    return client.buildAuthorizationUrl(configuration, {
      redirect_uri: this.config.redirectUri,
      scope: 'openid email profile',
      state: login.state,
      nonce: login.nonce,
      code_challenge: await client.calculatePKCECodeChallenge(login.codeVerifier),
      code_challenge_method: 'S256',
      // No prompt=login for links: Authentik sends a signed-in person to its authentication flow for it, which by
      // default only admits signed-out people ("Der Flow gilt nicht für den aktuellen Nutzer"). Instead the app
      // says which provider account it linked, with the way to undo it.
    });
  }

  private remember(login: PendingLogin): void {
    // Maps iterate in insertion order and every login lives equally long: the expired ones are at the front.
    for (const [state, entry] of this.pending) {
      if (entry.expiresAt > Date.now() && this.pending.size < MAX_PENDING) break;
      this.pending.delete(state);
    }
    this.pending.set(login.state, login);
  }

  /**
   * The pending login of this state, taken out so it works once only; null when it is unknown, expired or was
   * started in another browser (someone else's callback URL must not sign this browser in).
   */
  take(state: string | undefined, browser: string | undefined): PendingLogin | null {
    if (!state) return null;
    const login = this.pending.get(state);
    if (!login) return null;
    this.pending.delete(state);
    if (login.expiresAt <= Date.now() || !browser || login.browser !== browser) return null;
    return login;
  }

  /** Redeems the code of the provider's redirect (its query string) and returns who signed in. */
  async finish(login: PendingLogin, search: string): Promise<OidcIdentity> {
    const configuration = await this.discover();
    // Built from PUBLIC_URL, not from the request: behind the proxy only that matches the registered redirect URL.
    const currentUrl = new URL(this.config.redirectUri);
    currentUrl.search = search;
    try {
      const tokens = await client.authorizationCodeGrant(configuration, currentUrl, {
        expectedState: login.state,
        expectedNonce: login.nonce,
        pkceCodeVerifier: login.codeVerifier,
      });
      const claims: Record<string, unknown> = { ...tokens.claims()! };
      const subject = claims.sub as string;
      // Some providers keep e-mail and groups out of the ID token; their userinfo endpoint has them.
      const needsGroups = this.config.allowedGroups !== null && claims.groups === undefined;
      if ((!text(claims.email) || needsGroups) && configuration.serverMetadata().userinfo_endpoint) {
        Object.assign(claims, await client.fetchUserInfo(configuration, tokens.access_token, subject), { sub: subject });
      }
      return {
        // Discovery made sure the provider's metadata names exactly this issuer, and the library the ID token.
        issuer: this.config.issuer,
        subject,
        email: text(claims.email),
        emailVerified: claims.email_verified === true || claims.email_verified === 'true',
        name: text(claims.name) ?? text(claims.preferred_username),
        username: text(claims.preferred_username),
        groups: Array.isArray(claims.groups) ? claims.groups.filter((group) => typeof group === 'string') : null,
      };
    } catch (error) {
      throw new OidcError('failed', error);
    }
  }
}
