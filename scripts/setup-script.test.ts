// infra/setup.sh --env-only: a complete infra/.env with fresh secrets, never overwritten, and bad
// input refused. The full install (Docker) is exercised by the CI zap job and docs/DEPLOYMENT.md.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const root = new URL('..', import.meta.url);
const script = join(root.pathname.replace(/^\/([A-Za-z]:)/, '$1'), 'infra/setup.sh');
// On Windows "bash" may resolve to WSL; prefer Git for Windows' bash.
const gitBash = 'C:/Program Files/Git/bin/bash.exe';
const bash = process.platform === 'win32' && existsSync(gitBash) ? gitBash : 'bash';
const dir = mkdtempSync(join(tmpdir(), 'sbg-setup-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function run(envFile: string, args: string[], env: Record<string, string> = {}) {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('SBG_') && k !== 'ACME_EMAIL'));
  return spawnSync(bash, [script, '--env-only', ...args], { env: { ...clean, ...env, SBG_ENV_FILE: envFile }, encoding: 'utf8', input: '' });
}
const parse = (text: string) => Object.fromEntries(text.split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));

describe('infra/setup.sh --env-only', () => {
  it('writes every value the stack needs, with fresh secrets', () => {
    const a = join(dir, 'a.env');
    const b = join(dir, 'b.env');
    const env = { SBG_OIDC_GOOGLE_CLIENT_ID: 'id.apps.googleusercontent.com', SBG_OIDC_GOOGLE_CLIENT_SECRET: 'not-a-real-secret' };
    expect(run(a, ['--domain', 'guard.example.com', '--email', 'it@example.com'], env).status).toBe(0);
    expect(run(b, ['--domain', 'guard.example.com', '--email', 'it@example.com', '--no-oidc']).status).toBe(0);
    const x = parse(readFileSync(a, 'utf8'));
    const y = parse(readFileSync(b, 'utf8'));
    const example = parse(readFileSync(new URL('infra/.env.example', root), 'utf8'));
    for (const k of Object.keys(example).filter((k) => !['AGE_RECIPIENT', 'BACKUP_DIR'].includes(k))) expect(x, k).toHaveProperty(k);
    expect(x.SBG_DOMAIN).toBe('guard.example.com');
    expect(x.SECURITY_CONTACT).toBe('mailto:it@example.com');
    expect(x.SECURITY_TXT_EXPIRES).toMatch(/^\d{4}-\d{2}-\d{2}T00:00:00Z$/);
    expect(x.POSTGRES_PASSWORD).toMatch(/^[0-9a-f]{64}$/);
    expect(x.SBG_APP_PASSWORD).toMatch(/^[0-9a-f]{64}$/);
    expect(Buffer.from(x.SBG_SECRET_KEY ?? '', 'base64')).toHaveLength(32);
    expect(x.SBG_OIDC_GOOGLE_CLIENT_SECRET).toBe('not-a-real-secret');
    expect(y.SBG_OIDC_GOOGLE_CLIENT_ID).toBeUndefined();
    for (const k of ['POSTGRES_PASSWORD', 'SBG_APP_PASSWORD', 'SBG_SECRET_KEY']) expect(x[k]).not.toBe(y[k]);
  });

  it('never overwrites an existing file', () => {
    const a = join(dir, 'keep.env');
    expect(run(a, ['--domain', 'guard.example.com', '--email', 'it@example.com', '--no-oidc']).status).toBe(0);
    const before = readFileSync(a, 'utf8');
    const r = run(a, ['--domain', 'other.example.com', '--email', 'it@example.com', '--no-oidc']);
    expect(r.status).not.toBe(0);
    expect(readFileSync(a, 'utf8')).toBe(before);
  });

  it('refuses bad input instead of writing a broken file', () => {
    const cases: [string[], Record<string, string>][] = [
      [['--domain', 'https://guard.example.com/', '--email', 'it@example.com', '--no-oidc'], {}],
      [['--domain', 'guard.example.com', '--email', 'nobody', '--no-oidc'], {}],
      [['--email', 'it@example.com', '--no-oidc'], {}], // no domain and no terminal to ask
      [['--domain', 'guard.example.com', '--email', 'it@example.com', '--entra'], { SBG_OIDC_ENTRA_ISSUER: 'https://login.microsoftonline.com/common/v2.0', SBG_OIDC_ENTRA_CLIENT_ID: 'x', SBG_OIDC_ENTRA_CLIENT_SECRET: 'y' }],
      [['--domain', 'guard.example.com', '--email', 'it@example.com', '--google'], { SBG_OIDC_GOOGLE_CLIENT_ID: 'x', SBG_OIDC_GOOGLE_CLIENT_SECRET: 'a$b' }],
    ];
    cases.forEach(([args, env], i) => {
      const f = join(dir, `bad${i}.env`);
      expect(run(f, args, env).status, args.join(' ')).not.toBe(0);
      expect(existsSync(f), args.join(' ')).toBe(false);
    });
  });
});
