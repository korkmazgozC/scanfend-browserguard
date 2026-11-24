// S1-02 acceptance: forbidden patterns fail lint (CLAUDE.md rules 2–5, 9).
import { ESLint } from 'eslint';
import { describe, expect, it } from 'vitest';

const eslint = new ESLint({ cwd: new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') });

async function errors(code: string, file = 'apps/extension/src/content/probe.ts'): Promise<string[]> {
  const [res] = await eslint.lintText(code, { filePath: file });
  return (res?.messages ?? []).filter((m) => m.severity === 2).map((m) => m.ruleId ?? 'parse');
}

describe('security lint gates', () => {
  it.each([
    ['innerHTML', 'document.body.innerHTML = "<b>x</b>";', 'no-restricted-properties'],
    ['outerHTML', 'document.body.outerHTML = "x";', 'no-restricted-properties'],
    ['insertAdjacentHTML', 'document.body.insertAdjacentHTML("beforeend", "x");', 'no-restricted-properties'],
    ['document.write', 'document.write("x");', 'no-restricted-properties'],
    ['fetch outside transport', 'void fetch("https://x.example");', 'no-restricted-globals'],
    ['XMLHttpRequest', 'new XMLHttpRequest();', 'no-restricted-globals'],
    ['WebSocket', 'new WebSocket("wss://x");', 'no-restricted-globals'],
    ['sendBeacon', 'navigator.sendBeacon("https://x", "d");', 'no-restricted-properties'],
    ['eval', 'eval("1");', 'no-eval'],
    ['new Function', 'new Function("return 1");', 'no-new-func'],
    ['string timer', 'setTimeout("alert(1)", 1);', 'no-restricted-syntax'],
    ['postMessage listener', 'window.addEventListener("message", () => undefined);', 'no-restricted-syntax'],
    ['any', 'export const x: any = 1;', '@typescript-eslint/no-explicit-any'],
    ['ts-ignore', '// @ts-ignore\nexport const x = 1;', '@typescript-eslint/ban-ts-comment'],
  ])('rejects %s', async (_name, code, rule) => {
    expect(await errors(code)).toContain(rule);
  });

  it('rejects HTML rendering in the console (React)', async () => {
    const file = 'apps/console/src/probe.tsx';
    expect(await errors('export const x = <div dangerouslySetInnerHTML={{ __html: "<b>x</b>" }} />;', file)).toContain('no-restricted-syntax');
    expect(await errors('document.body.innerHTML = "x";', file)).toContain('no-restricted-properties');
  });

  it('allows fetch only in background/transport.ts', async () => {
    expect(await errors('export const f = () => fetch("https://x.example");', 'apps/extension/src/background/transport.ts')).toEqual([]);
  });
});
