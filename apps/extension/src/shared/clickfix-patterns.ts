// ClickFix command patterns (PRD F6). Used by the MAIN-world clipboard hook, which runs before
// page code and must not depend on globals the page can later patch: callers pass a `test`
// function captured at startup, and nothing here calls a String or Array method.

export type RegexTest = (re: RegExp, s: string) => boolean;

/** Longest blocked command the hook hands to the isolated world for "copy anyway" (ADR-0008). */
export const MAX_HOOK_TEXT = 4096;

// Patterns are linear (bounded quantifiers, no nesting).

/**
 * Marks of an attack payload, rare in what people copy on purpose: an encoded or hidden-window
 * PowerShell, a script host or system tool fetching from the network, cmd launching a downloader.
 */
const STRONG_PATTERNS: readonly RegExp[] = [
  /\b(?:powershell|pwsh)(?:\.exe)?\b[^\n]{0,300}\s-e(?:nc(?:odedcommand)?)?\s{1,10}[A-Za-z0-9+/=]{20,}/i,
  /\bfrombase64string\b/i,
  /\b(?:powershell|pwsh)(?:\.exe)?\b[^\n]{0,300}\s-w(?:in(?:dowstyle)?)?\s{1,10}h(?:idden)?\b/i,
  /\bmshta(?:\.exe)?\b[^\n]{0,200}(?:https?:|javascript:|vbscript:)/i,
  /\bcertutil(?:\.exe)?\b[^\n]{0,100}-urlcache\b/i,
  /\bbitsadmin(?:\.exe)?\b[^\n]{0,100}\/transfer\b/i,
  /\b(?:rundll32|regsvr32)(?:\.exe)?\b[^\n]{0,200}(?:https?:|javascript:|scrobj)/i,
  /\bconhost(?:\.exe)?\b[^\n]{0,60}--headless\b/i,
  /\bstart\s{1,5}\/min\b/i,
  /\bcmd(?:\.exe)?\s{1,10}\/[ck]\b[^\n]{0,300}\b(?:powershell|pwsh|mshta|curl|wget|certutil|bitsadmin)\b/i,
];

/** Fetch and run in one go. Real installers (scoop, pnpm, Homebrew) look exactly like this too. */
const CHAIN_PATTERNS: readonly RegExp[] = [
  /\b(?:curl|wget)\b[^\n|]{0,500}\|\s{0,10}(?:sudo\s{1,5})?(?:ba|z)?sh\b/i,
  /\b(?:ba|z)?sh\b\s{1,5}(?:-c\s{1,5}["']?\$\(|<\()\s{0,5}(?:curl|wget)\b/i,
  /\b(?:irm|iwr|invoke-restmethod|invoke-webrequest|curl|wget)\b[^\n|]{0,500}\|\s{0,10}(?:iex|invoke-expression)\b/i,
  /\b(?:iex|invoke-expression)\b[^\n]{0,300}(?:\birm\b|\biwr\b|\binvoke-restmethod\b|\binvoke-webrequest\b|\bdownloadstring\b|\bnet\.webclient\b|https?:)/i,
  /\bdownload(?:string|file)\b[^\n]{0,20}\(/i,
];

/** A shell word, and a trailing comment that dresses the command up as a verification step. */
const RE_SHELL_WORD = /\b(?:powershell|pwsh|mshta|cmd|curl|wget|iex|irm|iwr|bash|sh)\b/i;
const RE_PRETEXT_COMMENT = /(?:#|\brem\b|::)[^\n]{0,80}(?:captcha|robot|i am human|not a human|verif(?:y|ication)\s{0,3}(?:id|code|#)|cloudflare|doğrulama (?:kodu|no)|[✅☑✔])/i;

const defaultTest: RegexTest = (re, s) => re.test(s);

function any(patterns: readonly RegExp[], text: string, test: RegexTest): boolean {
  // Indexed loop on purpose: page code may have patched Array iterators after the hook was installed.
  for (let i = 0; i < patterns.length; i++) {
    const re = patterns[i];
    if (re !== undefined && test(re, text)) return true;
  }
  return false;
}

export type CommandVerdict = 'strong' | 'chain' | 'none';

/**
 * `strong`: never let a page put this on the clipboard. `chain`: a download-and-run command,
 * blocked unless the user can see it on the page (see `shownOnPage`). `none`: not our business.
 */
export function commandVerdict(text: string, test: RegexTest = defaultTest): CommandVerdict {
  if (text.length === 0) return 'none';
  if (any(STRONG_PATTERNS, text, test)) return 'strong';
  if (test(RE_SHELL_WORD, text) && test(RE_PRETEXT_COMMENT, text)) return 'strong';
  return any(CHAIN_PATTERNS, text, test) ? 'chain' : 'none';
}

/** True for anything the hook would stop when it knows nothing about the page. */
export function isSuspiciousCommand(text: string, test: RegexTest = defaultTest): boolean {
  return commandVerdict(text, test) !== 'none';
}

const MIN_TOKEN = 5;
const MAX_TOKENS = 40;

/**
 * Whether the words of `command` are part of the text the page shows. A ClickFix page puts on
 * the clipboard a command the victim never sees; a documentation page copies what is printed in
 * front of the reader. Compared word by word (words of 5+ characters) so that line breaks,
 * prompts and spacing do not matter. Plain loops and charCodeAt/indexOf through `find` only.
 */
export function shownOnPage(
  command: string,
  pageText: string,
  find: (haystack: string, needle: string) => boolean = (h, n) => h.indexOf(n) >= 0,
): boolean {
  let compared = 0;
  let start = -1;
  for (let i = 0; i <= command.length && compared < MAX_TOKENS; i++) {
    const c = i < command.length ? command.charCodeAt(i) : 32;
    const space = c === 32 || c === 9 || c === 10 || c === 13 || c === 160;
    if (!space) {
      if (start < 0) start = i;
      continue;
    }
    if (start >= 0 && i - start >= MIN_TOKEN) {
      let token = '';
      for (let j = start; j < i; j++) token += command[j];
      if (!find(pageText, token)) return false;
      compared++;
    }
    start = -1;
  }
  return compared > 0;
}

// Second layer: instruction text on the page (PRD F6).
const RE_RUN_DIALOG = /\b(?:win(?:dows)?(?:\s{0,3}(?:tuşu|tusu|key|logo key))?|⊞)\s{0,3}\+\s{0,3}[rx]\b/i;
const RE_PASTE = /\b(?:ctrl|control|strg)\s{0,3}\+\s{0,3}v\b/i;
/** The pretext: a human check. Plain "verify" or "press Enter" is in every help article. */
const RE_PRETEXT =
  /robot|captcha|insan olduğunuzu|i am human|you are human|are you human|not a human|cloudflare|güvenlik kontrol|security check|doğrulama adım|verification step|verify you|doğrulamak için/i;
/** Run dialog, paste and pretext must sit together, as steps of one instruction. */
const RE_STEPS_NEAR = /(?:win(?:dows)?|⊞)[^]{0,400}(?:ctrl|control|strg)\s{0,3}\+\s{0,3}v|(?:ctrl|control|strg)\s{0,3}\+\s{0,3}v[^]{0,400}(?:win(?:dows)?|⊞)/i;

export function looksLikeClickfixInstructions(text: string, test: RegexTest = defaultTest): boolean {
  return test(RE_RUN_DIALOG, text) && test(RE_PASTE, text) && test(RE_PRETEXT, text) && test(RE_STEPS_NEAR, text);
}

/** A human check asked next to a command: the pretext of every ClickFix page, with or without key names. */
const RE_HUMAN_CHECK =
  /\b(?:i am|i'm) (?:not a robot|human)\b|verify (?:that )?you(?: are|'re) (?:a )?human|are you (?:a )?human|robot değilim|robot olmadığınızı|insan olduğunuzu/i;

export function looksLikeHumanCheck(text: string, test: RegexTest = defaultTest): boolean {
  return test(RE_HUMAN_CHECK, text);
}

/** Measured facts about the element that prints a piece of text (all lengths in CSS pixels). */
export interface TextBox {
  left: number;
  top: number;
  right: number;
  bottom: number;
  viewportWidth: number;
  viewportHeight: number;
  fontSize: number;
  textIndent: number;
  /** Largest channel difference between text and background, 0-255; undefined when unknown. */
  contrast: number | undefined;
  /** Alpha of the text colour, 0-1. */
  alpha: number;
}

const MIN_BOX = 3;
const MIN_FONT = 5;
const MAX_INDENT = 200;
const MIN_CONTRAST = 24;
const MIN_ALPHA = 0.25;

/**
 * Whether a person looking at the window can read text printed in this box: it has a size, lies
 * inside the window, and is not drawn tiny, shifted away, transparent or in the background colour.
 */
export function boxIsReadable(b: TextBox): boolean {
  if (b.right - b.left < MIN_BOX || b.bottom - b.top < MIN_BOX) return false;
  if (b.right <= 0 || b.bottom <= 0 || b.left >= b.viewportWidth || b.top >= b.viewportHeight) return false;
  if (b.fontSize < MIN_FONT) return false;
  if (b.textIndent > MAX_INDENT || b.textIndent < -MAX_INDENT) return false;
  if (b.alpha < MIN_ALPHA) return false;
  return b.contrast === undefined || b.contrast >= MIN_CONTRAST;
}

/** Cheap pre-filter run before reading layout-dependent innerText. */
export function mightContainPasteInstruction(text: string): boolean {
  return RE_PASTE.test(text);
}
