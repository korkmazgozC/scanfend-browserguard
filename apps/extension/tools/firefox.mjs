// Firefox variant of the manifest (ADR-0022). The Chromium manifest is the source; this drops what
// Firefox does not have and adds what it requires. Used by build.mjs --browser=firefox.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** Add-on id: fixed, so managed storage (policies.json "3rdparty") and updates find the add-on. */
export const GECKO_ID = 'browser-guard@scanfend';
/**
 * Firefox 140 (ESR): MAIN-world content scripts and install-time host permissions arrived by 128;
 * data_collection_permissions, which addons.mozilla.org requires for new add-ons, by 140.
 */
export const GECKO_MIN_VERSION = '140.0';
/** Permissions Firefox does not implement (OCR runs in a frame of the background page instead). */
const CHROMIUM_ONLY_PERMISSIONS = new Set(['offscreen', 'identity', 'identity.email']);

/**
 * @param {Record<string, unknown>} manifest Chromium manifest (already versioned)
 * @param {{ updateUrl?: string }} [options] update_url for the self-distributed signed .xpi
 */
export function toFirefoxManifest(manifest, options = {}) {
  const m = JSON.parse(JSON.stringify(manifest));
  delete m.minimum_chrome_version;
  delete m.key;
  delete m.update_url;
  delete m.storage; // managed_schema: Firefox takes managed storage from policies.json
  m.permissions = /** @type {string[]} */ (m.permissions).filter((p) => !CHROMIUM_ONLY_PERMISSIONS.has(p));
  // Firefox runs MV3 background scripts as an event page, not a service worker.
  m.background = { scripts: ['background.js'], type: 'module' };
  m.content_scripts = /** @type {Record<string, unknown>[]} */ (m.content_scripts).map((cs) => {
    const copy = { ...cs };
    delete copy.match_origin_as_fallback; // Chromium-only key
    return copy;
  });
  m.browser_specific_settings = {
    gecko: {
      id: GECKO_ID,
      strict_min_version: GECKO_MIN_VERSION,
      // Managed (organisation) installs send event summaries to the organisation's own server.
      data_collection_permissions: { required: ['browsingActivity', 'websiteActivity'] },
      ...(options.updateUrl ? { update_url: options.updateUrl } : {}),
    },
  };
  return m;
}

/**
 * Update manifest for a self-distributed signed .xpi (the file gecko.update_url points to).
 * @param {{ version: string; link: string }} input
 */
export function updatesJson({ version, link }) {
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('version must be x.y.z');
  if (!link.startsWith('https://')) throw new Error('update_link must be https');
  return `${JSON.stringify({ addons: { [GECKO_ID]: { updates: [{ version, update_link: link }] } } }, null, 2)}\n`;
}

// CLI: node tools/firefox.mjs updates --version 0.7.0 --link https://… --out updates-firefox.json
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const get = (name) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  if (args[0] !== 'updates' || !get('version') || !get('link') || !get('out')) {
    process.stderr.write('usage: node tools/firefox.mjs updates --version x.y.z --link https://… --out file\n');
    process.exit(2);
  }
  writeFileSync(get('out'), updatesJson({ version: get('version'), link: get('link') }));
}
