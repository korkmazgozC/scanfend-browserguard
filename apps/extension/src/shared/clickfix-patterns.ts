// ClickFix command patterns (PRD F6). Used by the MAIN-world clipboard hook, which runs before
// page code and must not depend on globals the page can later patch: callers pass a `test`
// function captured at startup.

export type RegexTest = (re: RegExp, s: string) => boolean;

/** Longest blocked command the hook hands to the isolated world for "copy anyway" (ADR-0008). */
export const MAX_HOOK_TEXT = 4096;

// Patterns are linear (bounded quantifiers, no nesting).
export const COMMAND_PATTERNS: readonly RegExp[] = [
  /\b(?:powershell|pwsh)(?:\.exe)?\b/i,
  /\bmshta(?:\.exe)?\b/i,
  /\bcmd(?:\.exe)?\s{1,10}\/[ck]\b/i,
  /\b(?:curl|wget)\b[^\n|]{0,500}\|\s{0,10}(?:ba|z)?sh\b/i,
  /\biex\b|\binvoke-expression\b/i,
  /\s-e(?:nc(?:odedcommand)?)?\s{1,10}[A-Za-z0-9+/=]{20,}/i,
  /\b(?:rundll32|regsvr32|certutil|bitsadmin|conhost)(?:\.exe)?\b/i,
  /\bfrombase64string\b/i,
  /\bstart-process\b|\bdownloadstring\b|\bnet\.webclient\b/i,
];

const defaultTest: RegexTest = (re, s) => re.test(s);

/**
 * Indexed loop and no String methods on purpose: called from the MAIN world, where page code
 * may have patched Array iterators or String.prototype after our hook was installed.
 */
export function isSuspiciousCommand(text: string, test: RegexTest = defaultTest): boolean {
  if (text.length === 0) return false;
  for (let i = 0; i < COMMAND_PATTERNS.length; i++) {
    const re = COMMAND_PATTERNS[i];
    if (re !== undefined && test(re, text)) return true;
  }
  return false;
}

// Second layer: instruction text on the page (PRD F6).
const RE_RUN_DIALOG = /\b(?:win(?:dows)?(?:\s{0,3}(?:tuşu|tusu|key|logo key))?|⊞)\s{0,3}\+\s{0,3}[rx]\b/i;
const RE_PASTE = /\b(?:ctrl|control|strg)\s{0,3}\+\s{0,3}v\b/i;
const RE_VERIFY =
  /doğrula|dogrula|verif|robot|captcha|insan olduğunuzu|human|güvenlik kontrol|security check|cloudflare|enter tuşuna|press enter/i;

export function looksLikeClickfixInstructions(text: string): boolean {
  return RE_RUN_DIALOG.test(text) && RE_PASTE.test(text) && RE_VERIFY.test(text);
}

/** Cheap pre-filter run before reading layout-dependent innerText. */
export function mightContainPasteInstruction(text: string): boolean {
  return RE_PASTE.test(text);
}
