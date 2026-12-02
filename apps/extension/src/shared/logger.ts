// Logs only fixed codes — never content, URLs, passwords or user data (CLAUDE.md rule 1).
declare const __DEV__: boolean;

export function logCode(code: string): void {
  if (typeof __DEV__ !== 'undefined' && __DEV__) console.debug(`[sbg] ${code}`);
}

/** Maps an unknown error to a short, content-free code. */
export function errorCode(prefix: string, err: unknown): string {
  const name = err instanceof Error ? err.name : 'unknown';
  // Only code characters: an error name is not ours to trust, and the event schema rejects others.
  return `${prefix}:${name}`.replace(/[^A-Za-z0-9_.:-]/g, '_').slice(0, 64);
}
