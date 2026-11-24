// Bundles the API and the migration runner into self-contained ESM files for the Docker image
// (no node_modules needed at runtime). Type checking is done separately by `tsc -b`.
import { build } from 'esbuild';

await build({
  entryPoints: { index: 'src/index.ts', migrate: '../../packages/db/src/migrate.ts' },
  outdir: 'dist/bundle',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  legalComments: 'external',
  external: ['pg-native'],
  // CommonJS dependencies (pg, fastify internals) call require() for Node built-ins.
  banner: { js: "import { createRequire as __sbgCreateRequire } from 'node:module'; const require = __sbgCreateRequire(import.meta.url);" },
  logLevel: 'warning',
});
