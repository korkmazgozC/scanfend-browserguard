// CLAUDE.md rule 6: any change to permissions/host_permissions stops CI.
// Changing scripts/manifest-permissions.lock.json requires an ADR and user approval.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(readFileSync(`${root}apps/extension/manifest.json`, 'utf8'));
const lock = JSON.parse(readFileSync(`${root}scripts/manifest-permissions.lock.json`, 'utf8'));

const norm = (a) => JSON.stringify([...(a ?? [])].sort());
const errors = [];
for (const key of ['permissions', 'host_permissions', 'optional_permissions', 'optional_host_permissions']) {
  if (norm(manifest[key]) !== norm(lock[key])) errors.push(`${key} changed: ${norm(manifest[key])} != ${norm(lock[key])}`);
}
if ('externally_connectable' in manifest) errors.push('externally_connectable must not be defined');
if ((manifest.web_accessible_resources ?? []).length !== 0) errors.push('web_accessible_resources must be empty');
const csp = manifest.content_security_policy?.extension_pages ?? '';
if (!csp.includes("script-src 'self'") || /(?<!wasm-)unsafe-eval|unsafe-inline|https?:/.test(csp)) errors.push('extension CSP weakened');

if (errors.length) {
  console.error('Manifest security gate FAILED:\n - ' + errors.join('\n - '));
  process.exit(1);
}
console.log('Manifest security gate OK');
