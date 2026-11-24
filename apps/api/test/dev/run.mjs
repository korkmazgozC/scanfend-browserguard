// Bundles and starts the local console dev stack (see console-dev.ts). Development only.
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { inlineUnicodeTrie } from '../../esbuild-plugins.mjs';

const outfile = new URL('../../dist/dev/console-dev.mjs', import.meta.url);
await build({
  entryPoints: [new URL('./console-dev.ts', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')],
  outfile: outfile.pathname.replace(/^\/([A-Za-z]:)/, '$1'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['pg-native'],
  plugins: [inlineUnicodeTrie],
  banner: { js: "import { createRequire as __sbgCreateRequire } from 'node:module'; const require = __sbgCreateRequire(import.meta.url);" },
  logLevel: 'warning',
});
process.env['SBG_DEV_MIGRATIONS_DIR'] = fileURLToPath(new URL('../../../../packages/db/migrations/', import.meta.url));
await import(outfile.href);
