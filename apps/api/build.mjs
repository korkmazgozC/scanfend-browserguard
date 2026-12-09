// Bundles the API, the migration runner, the operator CLI, the maintenance runner, the SIEM worker and the national-list worker into self-contained ESM files for the Docker image
// (no node_modules needed at runtime). Type checking is done separately by `tsc -b`.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { build } from 'esbuild';
import { inlineUnicodeTrie } from './esbuild-plugins.mjs';

await build({
  entryPoints: { index: 'src/index.ts', migrate: '../../packages/db/src/migrate.ts', admin: 'src/cli/admin.ts', maintenance: 'src/cli/maintenance.ts', siem: 'src/cli/siem.ts', intel: 'src/cli/intel.ts' },
  outdir: 'dist/bundle',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  legalComments: 'external',
  external: ['pg-native'],
  plugins: [inlineUnicodeTrie],
  // CommonJS dependencies (pg, fastify internals) call require() for Node built-ins.
  banner: { js: "import { createRequire as __sbgCreateRequire } from 'node:module'; const require = __sbgCreateRequire(import.meta.url);" },
  logLevel: 'warning',
});

// Report fonts (src/report/fonts.ts looks for ./fonts next to the bundle) and their license.
const fontPkg = dirname(createRequire(import.meta.url).resolve('dejavu-fonts-ttf/package.json'));
mkdirSync('dist/bundle/fonts', { recursive: true });
for (const f of ['ttf/DejaVuSans.ttf', 'ttf/DejaVuSans-Bold.ttf', 'LICENSE']) {
  copyFileSync(join(fontPkg, f), join('dist/bundle/fonts', f === 'LICENSE' ? 'DejaVu-LICENSE.txt' : f.slice(4)));
}
