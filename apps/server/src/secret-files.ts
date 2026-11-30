import { readFileSync } from 'node:fs';

/** The secrets that may come from a file via `<NAME>_FILE` (Docker/Kubernetes secrets under /run/secrets). */
export const SECRET_VARIABLES = ['GOOGLE_MAPS_API_KEY', 'IMMICH_API_KEY', 'OIDC_CLIENT_SECRET', 'SETUP_TOKEN'] as const;

/**
 * Returns a copy of `env` in which every name of `names` whose own value is unset or empty takes the
 * content of the file `<NAME>_FILE` names, minus one trailing newline (\n or \r\n). A non-empty `<NAME>`
 * wins, an empty file counts as unset, and a file that cannot be read throws so the start fails loudly.
 * Only that one file is read, never its directory. `env` itself (process.env) is left alone.
 */
export function resolveFileVariables(
  env: NodeJS.ProcessEnv,
  names: readonly string[] = SECRET_VARIABLES,
  read: (path: string) => string = (path) => readFileSync(path, 'utf8'),
): NodeJS.ProcessEnv {
  const resolved: NodeJS.ProcessEnv = { ...env };
  for (const name of names) {
    if (env[name]?.trim()) continue;
    const path = env[`${name}_FILE`]?.trim();
    if (!path) continue;
    let content: string;
    try {
      content = read(path);
    } catch (error) {
      throw new Error(`${name}_FILE=${path} is not readable: ${(error as Error).message}`);
    }
    content = content.endsWith('\r\n') ? content.slice(0, -2) : content.endsWith('\n') ? content.slice(0, -1) : content;
    if (content.trim()) resolved[name] = content;
    else delete resolved[name];
  }
  return resolved;
}
