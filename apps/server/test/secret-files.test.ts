import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config';
import { resolveFileVariables } from '../src/secret-files';

const dir = mkdtempSync(path.join(tmpdir(), 'itinera-secrets-'));
const file = (name: string, content: string) => {
  const p = path.join(dir, name);
  writeFileSync(p, content);
  return p;
};

describe('<NAME>_FILE', () => {
  it('reads the file without its trailing newline', () => {
    expect(resolveFileVariables({ IMMICH_API_KEY_FILE: file('a', 'from-file\r\n') }).IMMICH_API_KEY).toBe('from-file');
    expect(resolveFileVariables({ IMMICH_API_KEY_FILE: file('b', 'line\n\n') }).IMMICH_API_KEY).toBe('line\n');
  });

  it('lets a non-empty variable win', () => {
    const f = file('c', 'from-file\n');
    expect(resolveFileVariables({ IMMICH_API_KEY: 'from-env', IMMICH_API_KEY_FILE: f }).IMMICH_API_KEY).toBe('from-env');
    expect(resolveFileVariables({ IMMICH_API_KEY: '', IMMICH_API_KEY_FILE: f }).IMMICH_API_KEY).toBe('from-file');
  });

  it('treats an empty file as unset', () => {
    expect(resolveFileVariables({ IMMICH_API_KEY_FILE: file('d', '\n') })).not.toHaveProperty('IMMICH_API_KEY');
  });

  it('fails loudly on a missing file or a directory', () => {
    expect(() => resolveFileVariables({ OIDC_CLIENT_SECRET_FILE: path.join(dir, 'missing') })).toThrow(/OIDC_CLIENT_SECRET_FILE/);
    expect(() => resolveFileVariables({ OIDC_CLIENT_SECRET_FILE: dir })).toThrow(/OIDC_CLIENT_SECRET_FILE/);
  });

  it('only handles the listed secrets and leaves the input alone', () => {
    const env = { PUBLIC_URL_FILE: file('e', 'https://x.example\n') };
    expect(resolveFileVariables(env)).not.toHaveProperty('PUBLIC_URL');
    expect(env).toEqual({ PUBLIC_URL_FILE: path.join(dir, 'e') });
  });

  it('feeds loadConfig', () => {
    const config = loadConfig({ NODE_ENV: 'test', GOOGLE_MAPS_API_KEY_FILE: file('g', 'server-key\n') });
    expect(config.googleApiKey).toBe('server-key');
  });
});
