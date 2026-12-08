# Itinera / Docker

Example deployment (Komodo, Traefik, Vault agent). Host names, accounts and repository names are
placeholders such as `itinera.example.net`, `docker-host` and `<owner>/<gitops-repo>`; replace them with your own.

Itinera is a personal trip planner in the style of Wanderlog: lists of places, one section per
travel day with drag and drop, travel times and routes from Google, reservations with attachments,
and a budget. One container serves the API and the web app; data is a SQLite file plus uploaded
files. Source: `axelcypher/itinera-app`.

## Stack Components

| Service | Purpose | Image or source |
| --- | --- | --- |
| `init` | Creates `${DATA_ROOT}/itinera/data` owned by `1000:4096` (mode `0750`), then exits | `busybox:${BUSYBOX_IMAGE_VERSION}` |
| `itinera` | API, web app, Google Places/Routes proxy, daily SQLite snapshots | `ghcr.io/axelcypher/itinera-app:${ITINERA_IMAGE_VERSION}` |

Traefik publishes the app as `${ITINERA_DOMAIN}` (`itinera.example.net`) on the `https` entrypoint, with a
Let's Encrypt certificate from the `dns-cloudflare` resolver.
The app trusts exactly one proxy hop (`TRUST_PROXY=1`), which also turns on `Secure` cookies and HSTS.

## Contents

- [`compose.yaml`](./compose.yaml) - services, Traefik route, data bind mount
- [`prod.env`](./prod.env) - image tags, hostname, app settings
- [`secrets.ctmpl`](./secrets.ctmpl) - Vault-rendered Google keys, setup token, Immich key, OIDC client secret

## Requirements

- External Docker network `proxy` and Traefik `https` entrypoint
- Google Cloud project with **Places API (New)**, **Routes API** and **Maps JavaScript API** enabled,
  billing account with a budget alert (Places/Routes are pay-per-request; the app caches details 7 days,
  routes 30 days)
- A Komodo registry account for `ghcr.io` (the package is private)

## Secrets

Vault path `kv/docker-secrets/itinera`:

| Key | Required | Content |
| --- | --- | --- |
| `GOOGLE_MAPS_API_KEY` | yes | Server key, restricted to Places API (New) + Routes API |
| `GOOGLE_MAPS_BROWSER_KEY` | for the map | Browser key, Maps JavaScript API only, HTTP referrer `https://itinera.example.net/*`. Without it the map stays off (the server key is never sent to browsers in production) |
| `GOOGLE_MAPS_MAP_ID` | no | Map ID (vector map) for advanced markers; Google's demo ID otherwise |
| `IMMICH_API_KEY` | for photos | Immich API key with `album.read`, `asset.read`, `asset.view`; needs `IMMICH_URL` in `prod.env` |
| `SETUP_TOKEN` | recommended | Code asked for at registration, at least 12 characters, e.g. `openssl rand -hex 16` |
| `OIDC_CLIENT_ID` | for Authentik sign-in | Client ID of the Authentik provider (not secret; kept here next to the secret, `prod.env` would do too) |
| `OIDC_CLIENT_SECRET` | for Authentik sign-in | Client secret of the Authentik provider; needs `OIDC_ISSUER` in `prod.env` and `OIDC_CLIENT_ID` (without them it stops the app at start-up) |

vaultagent renders them to `/etc/komodo/secrets/itinera/secrets`. Optional keys are rendered with
`index`, so leaving them out does not fail the render.

## Environment Variables

| VARIABLE | CONTENT | DEFAULT VALUE | REQUIRED? |
| --- | --- | --- | --- |
| `ITINERA_IMAGE_VERSION` | App image tag (`sha-<commit>`), set by the itinera-app CI | none | required |
| `BUSYBOX_IMAGE_VERSION` | Image of the `init` service | none | required |
| `ITINERA_DOMAIN` | Host name the app is published under | none | required |
| `PLACES_PROVIDER` | `google` (or `mock` for offline fixtures) | `google` with a key | optional |
| `PLACES_LANGUAGE` | Language of Google results | `de` | optional |
| `GOOGLE_DAILY_LIMIT` | Billed Google place lookups (details, search) per UTC day, and photos per day on their own; `0` = none | `300` | optional |
| `GOOGLE_MONTHLY_LIMIT` | Billed Google place lookups per UTC month, and photos on their own (1000 keeps every SKU inside its free allowance) | `1000` | optional |
| `GOOGLE_AUTOCOMPLETE_DAILY_LIMIT` | Google autocomplete requests per UTC day | `1000` | optional |
| `GOOGLE_ROUTES_DAILY_LIMIT` | Google Routes requests per UTC day | `1000` | optional |
| `GOOGLE_AUTOCOMPLETE_MONTHLY_LIMIT` | Google autocomplete requests per UTC month | `8000` | optional |
| `GOOGLE_ROUTES_MONTHLY_LIMIT` | Google Routes requests per UTC month | `5000` | optional |
| `PLACE_PHOTO_DAYS` | Days a downloaded Google photo stays in `data/place-photos` before it is fetched again (`0` = keep for good) | `0` | optional |
| `ALLOW_REGISTRATION` | Allow accounts after the first one | `false` | optional |
| `SESSION_DAYS` | Session lifetime, renewed while in use | `30` | optional |
| `MAX_UPLOAD_MB` | Largest attachment | `20` | optional |
| `BACKUP_KEEP_DAYS` | Daily SQLite snapshots kept in `data/backups` (`0` = off) | `7` | optional |
| `LOG_LEVEL` | `info`, `warn`, `debug`, … | `info` | optional |
| `IMMICH_URL` | Immich base URL as the container reaches it; set together with `IMMICH_API_KEY` | none | optional |
| `IMMICH_PUBLIC_URL` | Immich URL for the browser's "In Immich öffnen", if different | `IMMICH_URL` | optional |
| `IMMICH_USERS` | E-mails of existing accounts that may use the library (not verified: never list one nobody has registered yet) | first account | optional |
| `PUBLIC_URL` | Address the browser opens (`https://itinera.example.net`); the OIDC redirect URL is built from it | none | required with OIDC |
| `OIDC_ISSUER` | Issuer of the Authentik application, exactly as in its discovery document: `https://auth.example.net/application/o/itinera/` | none (OIDC off) | optional |
| `OIDC_CLIENT_ID` | Client ID of the Authentik provider; set together with `OIDC_ISSUER` (here: from Vault) | none | optional |
| `OIDC_NAME` | Label of the sign-in button ("Mit … anmelden") | `Authentik` | optional |
| `OIDC_REGISTRATION` | A first sign-in through Authentik creates an account; the Authentik application's bindings decide who | `ALLOW_REGISTRATION` | optional |
| `OIDC_TRUST_EMAIL` | Fallback: link an existing, not yet linked account by e-mail although Authentik reports the address as unverified; remove after the first sign-in (see below) | `false` | optional |
| `OIDC_ALLOWED_GROUPS` | Comma-separated Authentik groups; only their members may sign in through Authentik (checked at every such sign-in); also lets the first account come from Authentik while `SETUP_TOKEN` is set | everyone the provider lets through | optional |
| `PASSWORD_LOGIN` | `false`: no sign-in or registration with password (refused at start-up without OIDC) | `true` | optional |
| `DATA_ROOT` | Host root for persistent data | `/data/persistent` | optional |

## Sign-in through Authentik

Optional: an "Mit Authentik anmelden" button on the login page, above the password form. It needs an image
with OIDC support (built from the commit that added it, or later).

In Authentik (`https://auth.example.net`, admin interface):

1. **Applications → Providers → Create → OAuth2/OpenID Provider**
   - Name `Itinera`, authorization flow `default-provider-authorization-implicit-consent` (or the explicit one)
   - Client type **Confidential**; note the generated **Client ID** and **Client Secret**
   - Redirect URIs: `Strict`, `https://itinera.example.net/api/auth/oidc/callback`
   - **Signing Key**: a certificate, e.g. `authentik Self-signed Certificate`. Required: without one Authentik signs
     ID tokens with the client secret (HS256), which the app refuses.
   - Advanced protocol settings: scopes `openid`, `email`, `profile` (the default mappings), subject mode
     `Based on the User's hashed ID` (the default; the app recognises people by it, so do not change it later)
2. **Applications → Applications → Create**: name `Itinera`, slug **`itinera`**, provider `Itinera`,
   launch URL `https://itinera.example.net/`. The slug makes the issuer
   `https://auth.example.net/application/o/itinera/`; renaming it later changes the issuer, and linked accounts no
   longer match.
   **Bind a group or policy to the application** so only the intended Authentik users can use it at all
   (`OIDC_ALLOWED_GROUPS` repeats such a check in the app).
3. Check: `curl -fsS https://auth.example.net/application/o/itinera/.well-known/openid-configuration` shows
   `"issuer": "https://auth.example.net/application/o/itinera/"` and `id_token_signing_alg_values_supported`
   `["RS256"]`.

Then in this stack, in one change:

1. Vault `kv/docker-secrets/itinera`: add `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`. They are only rendered by a
   `secrets.ctmpl` that knows them, so they wait there harmlessly until step 2 is deployed.
2. `prod.env`: set `OIDC_ISSUER`, keep `PUBLIC_URL`; deploy together with the `secrets.ctmpl` that renders the two
   keys (the keys without the issuer stop the app at start-up, like `IMMICH_API_KEY` without `IMMICH_URL`).
3. Deploy. The log shows `OIDC provider discovered` (or why discovery failed; password sign-in keeps working).
4. **Link the existing account** (recommended): sign in with the password, open the user menu (top right) and choose
   **Mit Authentik verknüpfen**. It links the Authentik account signed in in this browser (or signing in there), and
   back in the app a notice names it, so a wrong one can be unlinked at once. No `prompt=login`: Authentik sends a
   signed-in person to its authentication flow for it, which by default only admits signed-out people ("Der Flow gilt
   nicht für den aktuellen Nutzer"). From then on **Mit Authentik anmelden** on the login
   page opens this account, and the user menu shows the linked Authentik account (its e-mail, or its username). The
   e-mail addresses need not match, and nothing has to be trusted. **Verknüpfung mit Authentik lösen** undoes it; it
   is only offered (and the server only accepts it) while the account keeps its password as a way in, so nobody locks
   themselves out.

How accounts are matched: an Authentik user is recognised by issuer and subject, not by e-mail; an account is linked
to at most one Authentik user. Without the explicit link, the first sign-in through Authentik is linked to the
existing account with the same e-mail address only when Authentik reports the address as verified, or
`OIDC_TRUST_EMAIL=true`, and only when that account is not linked yet. Authentik's default `email` mapping reports
addresses as unverified and does not keep them unique, so `OIDC_TRUST_EMAIL=true` is a fallback (e.g. for an account
without a password together with `PASSWORD_LOGIN=false`): set it only while nobody can enter someone else's address
in Authentik (no self-service enrollment or e-mail change), and **remove it after the first sign-in**. Without an
account to link, a new one is created (the first account always, more only with `OIDC_REGISTRATION=true`, which
defaults to `ALLOW_REGISTRATION`); it has no password. `OIDC_REGISTRATION=true` with `ALLOW_REGISTRATION=false`
creates accounts for whoever the Authentik application admits while the password registration form stays closed. While `SETUP_TOKEN` is set, the very first account cannot come from
Authentik unless `OIDC_ALLOWED_GROUPS` is set: register it with the setup code, then link it (with
`PASSWORD_LOGIN=false` as well, the app logs a warning at start-up that nobody could create it). Once there is an
account, `SETUP_TOKEN` with `ALLOW_REGISTRATION=true` only guards registering with a password: every Authentik user
the application admits gets an account without the code, so Authentik decides who gets in.
Signing out ends the Itinera session only, not the one at Authentik, so the button signs straight back in.
When everything works, `PASSWORD_LOGIN=false` turns password sign-in off.

**Taking access away.** Removing someone from the application's group in Authentik (or from
`OIDC_ALLOWED_GROUPS`, or disabling them there) only stops new sign-ins through Authentik. Their open Itinera
sessions keep working: a session in use is renewed and never expires (only one left unused for up to `SESSION_DAYS`
does). Their access tokens (`itn_…`) keep working, and a password of the account still signs in. To cut them off
right away, end their sessions and tokens and remove the password, all at once (the account stays, reachable again
only through Authentik):

```bash
docker exec itinera node -e '
const db = require("better-sqlite3")("/data/itinera.db");
db.transaction(() => {
  const user = db.prepare("SELECT id FROM users WHERE email = ?").get(process.argv[1]);
  if (!user) throw new Error("no such account");
  console.log(db.prepare("DELETE FROM sessions WHERE user_id = ?").run(user.id).changes, "sessions ended");
  console.log(db.prepare("DELETE FROM api_tokens WHERE user_id = ?").run(user.id).changes, "tokens revoked");
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run("!oidc", user.id);
})();
' person@example.com
```

## Deployment (activation, in this order)

The stack runs on `docker-host` and is tagged `auto-deploy`: a push to the GitOps repository that changes its
files deploys it (procedure `deploy-changed-stacks`).

1. **Vault first**: create `kv/docker-secrets/itinera` with at least `GOOGLE_MAPS_API_KEY` (and
   `IMMICH_API_KEY`, since `IMMICH_URL` is set). vaultagent renders the templates of every stack on
   `docker-host`; a template whose Vault path does not exist fails each cycle and turns `vault-agent` unhealthy.
2. **Image**: `ghcr.io/axelcypher/itinera-app:sha-<commit>` in `ITINERA_IMAGE_VERSION` in `prod.env`, from the
   app repository's workflow, or built and pushed by hand after the same smoke test.
3. **Seed** (optional, before the first deploy): move existing data over, see
   [Moving existing data](#moving-existing-data). The account comes along, so there is nothing to register.
4. **Copy** `apps/docker/itinera/` and `komodo/apps/itinera.toml` into the GitOps repository, commit and push:
   that deploys it. Without a seed, register right away (with the setup token).
5. **Check**: `curl -fsS https://itinera.example.net/api/health` answers `{"status":"ok"}`; the
   container has a healthcheck on the same endpoint; Komodo ignores the exited `init` service.
6. **New images by CI** (optional): in the app repository, variable
   `ITINERA_DEPLOY_REPOSITORY=<owner>/<gitops-repo>` and secret `ITINERA_DEPLOY_TOKEN` (fine-grained
   PAT, *Contents: read and write* on the GitOps repository only). The workflow then bumps
   `ITINERA_IMAGE_VERSION` in `prod.env` after every build of `main`.

## Moving existing data

A seed is a consistent copy of another instance's `itinera.db` (accounts, trips, photo assignments,
saved places, share and calendar links, the Google cache), taken while that instance runs:
`VACUUM INTO` through the app's own better-sqlite3, without its sign-in sessions. It holds password
hashes, so it never goes into Git or an image; in the app repository it lives in the ignored `data/seed/`.

1. Copy it to the host, e.g. `scp data/seed/itinera.db docker-host:/tmp/itinera-seed.db`.
2. Before the stack is deployed (or with it stopped), put it in place with the app's ownership:
   ```bash
   install -d -o 1000 -g 4096 -m 0750 /data/persistent/itinera/data
   install -o 1000 -g 4096 -m 0640 /tmp/itinera-seed.db /data/persistent/itinera/data/itinera.db
   rm -f /data/persistent/itinera/data/itinera.db-wal /data/persistent/itinera/data/itinera.db-shm /tmp/itinera-seed.db
   ```
3. Deploy. Migrations newer than the seed run on start-up; sign in with the old account.
4. Photos need the same Immich (`IMMICH_URL` plus `IMMICH_API_KEY`): assignments point at its asset ids.
   Share links keep working under the new host name (`https://itinera.example.net/share/…`); calendar
   subscriptions have to be re-added with the new address.
5. Attachments are files in `uploads/`; copy that directory next to the database (same ownership) if
   the old instance has any.

## Persistent Data and Backups

| Host path | Container path | Content |
| --- | --- | --- |
| `${DATA_ROOT}/itinera/data` | `/data` | `itinera.db` (+ WAL files), `uploads/`, `backups/itinera-YYYY-MM-DD.db` |

The app runs as `1000:4096` like the other bind-mounted stacks; the `init` service fixes the
ownership of the directory on every deploy, and files are created `0640` (umask `027`). Once a
day the app writes a consistent snapshot with SQLite's online backup API and keeps
`BACKUP_KEEP_DAYS` of them. The path is inside `DATA_ROOT` and therefore covered by `backup-02`
(restic, running as root), snapshots and uploads included.

Restore:

1. Stop the stack in Komodo.
2. Pick a snapshot from `data/backups/`, or get one (and the uploads) back from restic into a scratch
   directory first, e.g.:
   ```bash
   docker exec backup restic restore latest --target /tmp/itinera-restore --include /data/itinera/data
   docker cp backup:/tmp/itinera-restore/data/itinera/data /tmp/itinera-restore
   ```
3. Copy it over `itinera.db` keeping the app's ownership, and drop the old WAL files:
   ```bash
   cd /data/persistent/itinera/data
   install -o 1000 -g 4096 -m 0640 backups/itinera-2026-06-15.db itinera.db
   # or, from the restic copy:
   # install -o 1000 -g 4096 -m 0640 /tmp/itinera-restore/backups/itinera-2026-06-15.db itinera.db
   rm -f itinera.db-wal itinera.db-shm
   ```
4. When restoring from restic, bring the uploads back too, then remove the copies (they hold boarding
   passes and ID scans):
   ```bash
   cp -a /tmp/itinera-restore/uploads/. uploads/
   chown -R 1000:4096 uploads && chmod -R u=rwX,g=rX,o= uploads
   rm -rf /tmp/itinera-restore && docker exec backup rm -rf /tmp/itinera-restore
   ```
5. Start the stack; migrations run on start-up.

Attachments are files in `uploads/`; restore them from restic together with the database, or
attachments added after the snapshot are lost and ones deleted after it show up without a file.

## Updates

The itinera-app CI runs a format check, lint, typecheck, tests and `npm audit`, builds the image, smoke-tests it as
`1000:4096` on a bind mount and only then pushes it. Builds of `main` write the new `sha-<commit>`
tag into `prod.env` (once the deploy variables are set). Base images and actions are pinned and
updated through Dependabot in the app repository; `BUSYBOX_IMAGE_VERSION` through Renovate here.

## Important Notes

- The first account can always be created. Register right after the first deploy, or set
  `SETUP_TOKEN` so nobody else can.
- The browser key must allow the exact page origin as HTTP referrer, otherwise the map shows
  "Google hat den Kartenschlüssel abgelehnt".
- `TRUST_PROXY=1` trusts the nearest hop. Every container on the shared `proxy` network could
  reach the app directly and forge `X-Forwarded-For` (fresh login rate-limit buckets); acceptable
  in this setup. To pin it, set `TRUST_PROXY` to Traefik's address or the `proxy` subnet.
- The stack uses the host's DNS (no fixed resolvers), so `IMMICH_URL` resolves like on the host,
  e.g. to the LAN address of `immich.example.net`.
- Google photo names expire; the app refreshes them on demand and stores the new name, so a few
  photo lookups after a long break are expected.
