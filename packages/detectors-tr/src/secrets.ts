// Secrets (ADR-0017): private keys and well-known credential formats. Public keys and
// certificates are not secrets and are not reported. Like the other detectors this returns
// positions only, never the value.

/** A PEM private-key header (OpenSSH, PKCS#1/#8, EC, DSA, encrypted, PGP). */
const RE_PEM_HEADER = /-----BEGIN (?:[A-Z0-9]{1,20} ){0,3}PRIVATE KEY(?: BLOCK)?-----/g;
const RE_PUTTY = /PuTTY-User-Key-File-\d: /g;
const PEM_FOOTER_WITHIN = 20_000;

// Each alternative starts with a fixed prefix and has bounded quantifiers: linear time. In order:
// AWS access key id, GitHub tokens, GitHub fine-grained token, GitLab token, Slack tokens, Google
// API key, Stripe live keys, OpenAI / Anthropic style API keys, JWT.
const RE_TOKEN =
  /(?<![A-Za-z0-9_-])(?:(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])|gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255}|glpat-[A-Za-z0-9_-]{20,255}|xox[abposr]-[A-Za-z0-9-]{10,255}|AIza[A-Za-z0-9_-]{35}|[sr]k_live_[A-Za-z0-9]{20,255}|sk-[A-Za-z0-9_-]{20,255}|eyJ[A-Za-z0-9_-]{10,4096}\.eyJ[A-Za-z0-9_-]{10,4096}\.[A-Za-z0-9_-]{10,4096})/g;
/** scheme://user:password@host… — the whole URL is reported. */
const RE_URL_CREDENTIALS = /(?<![A-Za-z0-9+.-])[A-Za-z][A-Za-z0-9+.-]{1,20}:\/\/[^\s:/@]{1,64}:[^\s/@]{1,128}@\S{0,256}/g;

// What documentation prints in place of a secret: the provider's sample access key, and a
// connection string whose password is a placeholder ("password", "<password>", "${DB_PASS}").
const RE_DOC_SAMPLE_KEY = /^A[KS]IA[A-Z0-9]{9}EXAMPLE$/;
// A marker in place of the password is a placeholder wherever it points.
const RE_PLACEHOLDER_PASSWORD = /^[^:]{1,22}:\/\/[^:]{1,64}:(?:<[^>@]{1,40}>|\$\{[^}@]{1,40}\}|\{\{?[^}@]{1,40}\}?\}|\[[^\]@]{1,40}\]|%[A-Za-z_]{1,40}%|x{3,}|\*{3,})@/i;
// The word "password" is one only next to a host no real server has: a bare service name, the
// local machine, a documentation domain or a placeholder. On a real host it is a (weak) password.
const RE_PLACEHOLDER_WORD =
  /^[^:]{1,22}:\/\/[^:]{1,64}:(?:(?:your[_-]?)?(?:password|passwd|pass|pwd|secret|parola|sifre|şifre)|changeme|example)@(?:[^./:\s]{1,64}(?:[:/]|$)|127\.0\.0\.1(?:[:/]|$)|(?:[^/:\s]{1,200}\.)?(?:example\.(?:com|net|org)|example|test|local|localhost|invalid|internal)(?:[:/]|$)|[^/\s]{0,200}(?:[<{$]|your|host|server))/i;

export interface Span {
  start: number;
  end: number;
}

/** Up to the footer; without one, through the base64 body that follows the header. */
function pemEnd(text: string, headerEnd: number): number {
  const footer = text.indexOf('-----END ', headerEnd);
  const close = footer === -1 ? -1 : text.indexOf('-----', footer + 9);
  if (close !== -1 && close - headerEnd <= PEM_FOOTER_WITHIN) return close + 5;
  const window = text.slice(headerEnd, headerEnd + PEM_FOOTER_WITHIN);
  const stop = window.search(/[^A-Za-z0-9+/=\s,:-]/);
  return headerEnd + (stop === -1 ? window : window.slice(0, stop)).trimEnd().length;
}

/** Up to the end of the Private-MAC line; without one, the end of the header line. */
function puttyEnd(text: string, headerEnd: number): number {
  const mac = text.indexOf('Private-MAC: ', headerEnd);
  const from = mac !== -1 && mac - headerEnd <= PEM_FOOTER_WITHIN ? mac : headerEnd;
  const eol = text.indexOf('\n', from);
  return eol === -1 ? text.length : eol;
}

/** Non-overlapping spans of secrets in `text`, in order. */
export function findSecrets(text: string): Span[] {
  const spans: Span[] = [];
  for (const m of text.matchAll(RE_PEM_HEADER)) spans.push({ start: m.index, end: pemEnd(text, m.index + m[0].length) });
  for (const m of text.matchAll(RE_PUTTY)) spans.push({ start: m.index, end: puttyEnd(text, m.index + m[0].length) });
  for (const m of text.matchAll(RE_TOKEN)) {
    if (!RE_DOC_SAMPLE_KEY.test(m[0])) spans.push({ start: m.index, end: m.index + m[0].length });
  }
  for (const m of text.matchAll(RE_URL_CREDENTIALS)) {
    if (!RE_PLACEHOLDER_PASSWORD.test(m[0]) && !RE_PLACEHOLDER_WORD.test(m[0])) spans.push({ start: m.index, end: m.index + m[0].length });
  }

  // A token inside a key block (or a JWT inside a URL) is the same secret: keep the outer span.
  spans.sort((a, b) => a.start - b.start);
  const out: Span[] = [];
  for (const s of spans) {
    const last = out.at(-1);
    if (last && s.start < last.end) {
      last.end = Math.max(last.end, s.end);
      continue;
    }
    out.push({ ...s });
  }
  return out;
}
