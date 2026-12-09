/**
 * The host this frame runs as. A frame with no address of its own (about:blank, srcdoc) runs with
 * the origin of the page that made it, and a page can put its sign-in form or its copy button there.
 */
export function frameHost(loc: { hostname: string }, origin: string): string {
  if (loc.hostname) return loc.hostname.toLowerCase();
  try {
    const u = new URL(origin);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.hostname.toLowerCase() : '';
  } catch {
    return ''; // "null": data:, sandboxed frames, file:
  }
}
