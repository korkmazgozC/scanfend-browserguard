// Local pages for testing the installed extension by hand (docs/MANUAL-TEST.md). Development only.
//   node scripts/manual-test/server.mjs   ->  http://localhost:8787
// Each scenario is served on its own *.localhost host (Chrome resolves *.localhost to this machine),
// because the extension decides by hostname. Pages are fixed files; nothing is read from the request
// except the Host header, which only selects one of the entries below.
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 8787;
const here = fileURLToPath(new URL('.', import.meta.url));
const malicious = join(here, '../../test/malicious-pages');

/** host (without port) -> page file */
const PAGES = {
  localhost: join(here, 'index.html'),
  'clickfix.localhost': join(malicious, 'clickfix.html'),
  'realms.localhost': join(malicious, 'clickfix-realms.html'),
  'micros0ft-login.localhost': join(malicious, 'fake-login.html'),
  'm1crosoft-sso.localhost': join(malicious, 'aitm-microsoft.html'),
  'edevlet-dogrulama.localhost': join(malicious, 'fake-edevlet.html'),
  'yurtici-teslimat.localhost': join(malicious, 'fake-cargo.html'),
  'haber.localhost': join(malicious, 'bank-news.html'),
  'idp.localhost': join(here, 'idp.html'),
  'diger-site.localhost': join(here, 'other-site.html'),
  'engelli.localhost': join(here, 'blocked-target.html'),
};

createServer((req, res) => {
  const host = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
  const file = Object.hasOwn(PAGES, host) ? PAGES[host] : undefined;
  if (file === undefined) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('unknown test host');
    return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(readFileSync(file));
}).listen(PORT, '127.0.0.1', () => {
  console.log(`Manual test pages: http://localhost:${String(PORT)}`);
});
