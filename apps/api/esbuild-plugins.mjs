// esbuild plugins shared by the production bundle (build.mjs) and the console dev stack (test/dev/run.mjs).
import { dirname, join } from 'node:path';

/**
 * unicode-properties (pdfkit -> fontkit) resolves `#binary-trie` to a Node variant that reads
 * `./data.trie` next to the module at load time. Inside a bundle that file does not exist, so the
 * API would crash at startup. Use the variant with the trie inlined (base64) to keep the bundle
 * self-contained.
 * @type {import('esbuild').Plugin}
 */
export const inlineUnicodeTrie = {
  name: 'inline-unicode-trie',
  setup(build) {
    build.onResolve({ filter: /^#binary-trie$/ }, (args) => {
      if (!/[\\/]unicode-properties[\\/]/.test(args.importer)) return undefined;
      return { path: join(dirname(args.importer), 'binaryTrie.browser.js') };
    });
  },
};
