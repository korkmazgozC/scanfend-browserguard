// S4-05: the deployment templates in deploy/ must stay in sync with the extension's managed
// configuration schema (apps/extension/managed_schema.json) and must not carry real values.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const root = new URL('..', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, root), 'utf8');

const schema = JSON.parse(read('apps/extension/managed_schema.json')) as { properties: Record<string, unknown> };
const keys = Object.keys(schema.properties).sort();
const required = ['apiBaseUrl', 'enrollmentToken', 'tenantId'];

describe('deployment templates', () => {
  it('Google Admin "Policy for extensions" JSON covers every schema key in {"Value": …} form', () => {
    const json = JSON.parse(read('deploy/google-admin/policy-for-extensions.json')) as Record<string, { Value: unknown }>;
    expect(Object.keys(json).sort()).toEqual(keys);
    for (const k of keys) expect(json[k]).toHaveProperty('Value');
  });

  it('the Windows script writes every schema key for both Chrome and Edge', () => {
    const ps1 = read('deploy/windows/scanfend-policy.ps1');
    for (const k of keys) expect(ps1).toContain(`'${k}'`);
    expect(ps1).toContain('Software\\Policies\\Google\\Chrome');
    expect(ps1).toContain('Software\\Policies\\Microsoft\\Edge');
    expect(ps1).toContain('\\3rdparty\\extensions\\');
    expect(ps1).toContain('ExtensionInstallForcelist');
    // Windows PowerShell 5.1 reads BOM-less files as ANSI: keep the script ASCII-only.
    expect([...ps1].every((ch) => ch === '\t' || ch === '\n' || ch === '\r' || (ch >= ' ' && ch <= '~'))).toBe(true);
  });

  it('self-hosted installs use the id and update URL of the signed package (ADR-0016)', () => {
    const signing = JSON.parse(read('apps/extension/signing.json')) as { extensionId: string; updateUrl: string };
    const entry = `${signing.extensionId};${signing.updateUrl}`;
    expect(read('deploy/macos/scanfend-browser-guard.mobileconfig')).toContain(entry);
    const ps1 = read('deploy/windows/scanfend-policy.ps1');
    expect(ps1).toContain(`$SelfHostedId = '${signing.extensionId}'`);
    expect(ps1).toContain(`$SelfHostedUpdate = '${signing.updateUrl}'`);
  });

  it('the macOS profile carries the required keys', () => {
    const plist = read('deploy/macos/scanfend-browser-guard.mobileconfig');
    for (const k of required) expect(plist).toContain(`<key>${k}</key>`);
  });

  it('templates contain placeholders, not real tenant ids or tokens', () => {
    const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    for (const p of ['deploy/google-admin/policy-for-extensions.json', 'deploy/windows/scanfend-policy.ps1', 'deploy/macos/scanfend-browser-guard.mobileconfig']) {
      const text = read(p).replace(/00000000-0000-0000-0000-000000000000/g, '');
      expect(uuid.test(text), p).toBe(false);
      expect(text, p).not.toMatch(/[A-Za-z0-9_-]{43}/); // base64url 32-byte token shape
    }
  });
});
