// Security gates from docs/SECURITY.md §6. Violations fail CI.
import js from '@eslint/js';
import security from 'eslint-plugin-security';
import tseslint from 'typescript-eslint';

const htmlSinks = [
  { property: 'innerHTML', message: 'DOM HTML writes are forbidden (CLAUDE.md rule 4). Use textContent.' },
  { property: 'outerHTML', message: 'DOM HTML writes are forbidden (CLAUDE.md rule 4).' },
  { property: 'insertAdjacentHTML', message: 'DOM HTML writes are forbidden (CLAUDE.md rule 4).' },
  { object: 'document', property: 'write', message: 'document.write is forbidden (CLAUDE.md rule 4).' },
  { object: 'document', property: 'writeln', message: 'document.writeln is forbidden (CLAUDE.md rule 4).' },
  { object: 'navigator', property: 'sendBeacon', message: 'Network calls only in background/transport.ts.' },
  { object: 'window', property: 'fetch', message: 'Network calls only in background/transport.ts.' },
  { object: 'globalThis', property: 'fetch', message: 'Network calls only in background/transport.ts.' },
  { object: 'self', property: 'fetch', message: 'Network calls only in background/transport.ts.' },
];

const networkGlobals = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource'].map((name) => ({
  name,
  message: 'Network calls are allowed only in apps/extension/src/background/transport.ts (CLAUDE.md rule 2).',
}));

export default tseslint.config(
  { ignores: ['**/dist/**', '**/dist-e2e/**', '**/dist-crx/**', '**/dist-firefox/**', '**/dist-xpi/**', '**/node_modules/**', '**/coverage/**', '**/test-results/**', '**/playwright-report/**', '**/*.d.ts'] },
  js.configs.recommended,
  ...tseslint.configs.strict,
  security.configs.recommended,
  {
    languageOptions: { ecmaVersion: 2023, sourceType: 'module' },
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'no-script-url': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-ignore': true, 'ts-expect-error': 'allow-with-description' }],
      'no-restricted-properties': ['error', ...htmlSinks],
      'no-restricted-syntax': [
        'error',
        { selector: "JSXAttribute[name.name='dangerouslySetInnerHTML']", message: 'Forbidden (CLAUDE.md rule 4).' },
        { selector: "Property[key.name='dangerouslySetInnerHTML']", message: 'Forbidden (CLAUDE.md rule 4).' },
        {
          selector: "CallExpression[callee.property.name='addEventListener'][arguments.0.value='message']",
          message: 'Pages are hostile: window message events must not be listened to (CLAUDE.md rule 5).',
        },
        {
          selector: "CallExpression[callee.name=/^set(Timeout|Interval)$/][arguments.0.type='Literal']",
          message: 'String timers are eval (CLAUDE.md rule 3).',
        },
      ],
      // Detector code iterates arrays by numeric index; that is not an injection sink.
      'security/detect-object-injection': 'off',
    },
  },
  {
    files: ['apps/extension/src/**/*.ts', 'apps/extension/src/**/*.tsx'],
    rules: { 'no-restricted-globals': ['error', ...networkGlobals] },
  },
  {
    files: ['apps/extension/src/background/transport.ts'],
    rules: { 'no-restricted-globals': 'off' },
  },
  {
    // safe-regex star-height heuristic gives false positives on lookbehind-anchored patterns;
    // linearity is enforced instead by the 200 KB ReDoS tests (detectors.test.ts, clickfix.test.ts).
    files: ['packages/detectors-tr/src/**', 'apps/extension/src/shared/clickfix-patterns.ts'],
    rules: { 'security/detect-unsafe-regex': 'off' },
  },
  {
    files: ['**/test/**', 'scripts/**', 'apps/extension/build.mjs', 'apps/extension/tools/**'],
    rules: { 'security/detect-non-literal-fs-filename': 'off', 'security/detect-non-literal-regexp': 'off' },
  },
  {
    files: ['scripts/**', '**/*.config.{js,ts,mjs}', 'apps/extension/build.mjs', 'apps/extension/tools/**', 'apps/api/test/dev/*.mjs'],
    languageOptions: { globals: { console: 'readonly', process: 'readonly', URL: 'readonly', Buffer: 'readonly' } },
  },
  {
    // Console pentest scripts (docs/PENTEST-KONSOL-PLANI.md): Node, local dev stack only.
    files: ['apps/api/test/dev/pentest/*.mjs'],
    languageOptions: { globals: { console: 'readonly', process: 'readonly', URL: 'readonly', Buffer: 'readonly', fetch: 'readonly', setTimeout: 'readonly' } },
  },
);
