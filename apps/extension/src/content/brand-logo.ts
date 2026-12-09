// Brand logos recognised by their colours (docs/TESPIT-OLCUMU.md). A copied sign-in page can
// leave the brand out of every word and attribute and show it only as a picture; the four-colour
// Microsoft and Google marks are then the one thing that still says whose page it claims to be.
// Pixels are read on the device from images the page has already loaded; nothing is fetched.

const PALETTES: readonly (readonly number[])[] = [
  [0xf25022, 0x7fba00, 0x00a4ef, 0xffb900], // Microsoft
  [0x4285f4, 0xea4335, 0xfbbc05, 0x34a853], // Google
];
const TOLERANCE = 28;
/** Share of all pixels each colour must cover, and all four together. */
const MIN_EACH = 0.005;
const MIN_ALL = 0.04;

const near = (r: number, g: number, b: number, c: number) =>
  Math.abs(r - (c >> 16)) <= TOLERANCE && Math.abs(g - ((c >> 8) & 255)) <= TOLERANCE && Math.abs(b - (c & 255)) <= TOLERANCE;

/** True when RGBA pixel data carries all four colours of one brand mark in visible amounts. */
export function hasBrandPalette(rgba: ArrayLike<number>): boolean {
  const pixels = Math.floor(rgba.length / 4);
  if (pixels === 0) return false;
  for (const palette of PALETTES) {
    const counts = [0, 0, 0, 0];
    for (let i = 0; i < pixels; i++) {
      if ((rgba[i * 4 + 3] ?? 0) < 128) continue;
      const r = rgba[i * 4] ?? 0;
      const g = rgba[i * 4 + 1] ?? 0;
      const b = rgba[i * 4 + 2] ?? 0;
      for (let c = 0; c < 4; c++) {
        if (near(r, g, b, palette[c] ?? 0)) {
          counts[c] = (counts[c] ?? 0) + 1;
          break;
        }
      }
    }
    if (counts.every((n) => n / pixels >= MIN_EACH) && counts.reduce((a, n) => a + n, 0) / pixels >= MIN_ALL) return true;
  }
  return false;
}

const hex = (c: number) => c.toString(16).padStart(6, '0');
const rgbText = (c: number) => `rgb(${c >> 16},${(c >> 8) & 255},${c & 255})`;

/** True when the paint attributes of an inline SVG name all four colours of one brand mark. */
export function namesBrandPalette(paints: string): boolean {
  const s = paints.toLowerCase().replace(/\s+/g, '');
  return PALETTES.some((palette) => palette.every((c) => s.includes(`#${hex(c)}`) || s.includes(rgbText(c))));
}

const SIDE = 64;
const MAX_IMAGES = 8;
const MAX_SVGS = 12;
const MIN_SIZE = 16;
const MAX_SIZE = 1200;
// Not a claim to be the brand: partner badges, navigation, and "sign in with …" buttons.
const NOT_A_LOGO = 'footer, #footer, .footer, [role="contentinfo"], nav, a, button, label, select, [role="button"]';
const RE_SSO = /(?:sign|log) ?in with|continue with|ile (?:giriş|oturum|devam)|hesab[ıi]yla/i;

export function isPlainLogo(el: Element): boolean {
  if (typeof el.closest !== 'function' || el.closest(NOT_A_LOGO) !== null) return false;
  // A provider button built from plain boxes: the mark sits right next to "Sign in with …".
  for (let up = el.parentElement, i = 0; up !== null && i < 2; up = up.parentElement, i++) {
    const text = up.textContent ?? '';
    if (text.length <= 80 && RE_SSO.test(text)) return false;
  }
  return true;
}

export function imagePixels(doc: Document, img: HTMLImageElement): ArrayLike<number> | undefined {
  if (!img.complete || img.naturalWidth < MIN_SIZE || img.naturalHeight < MIN_SIZE || img.naturalWidth > MAX_SIZE || img.naturalHeight > MAX_SIZE) return undefined;
  try {
    const canvas = doc.createElement('canvas');
    canvas.width = SIDE;
    canvas.height = SIDE;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return undefined;
    ctx.drawImage(img, 0, 0, SIDE, SIDE);
    return ctx.getImageData(0, 0, SIDE, SIDE).data; // throws for an image from another origin
  } catch {
    return undefined;
  }
}

/**
 * Whether a Microsoft or Google mark is shown above the given credential field, outside links,
 * buttons, navigation and the footer.
 */
export function showsBrandLogo(doc: Document, field: Element): boolean {
  const before = (el: Element) => (field.compareDocumentPosition(el) & 2) !== 0; // DOCUMENT_POSITION_PRECEDING
  let svgs = 0;
  for (const svg of Array.from(doc.querySelectorAll('svg'))) {
    if (svgs >= MAX_SVGS) break;
    if (!before(svg) || !isPlainLogo(svg)) continue;
    svgs += 1;
    const paints: string[] = [];
    for (const el of Array.from(svg.querySelectorAll('[fill], [stroke], [style], [stop-color]')).slice(0, 60)) {
      paints.push(el.getAttribute('fill') ?? '', el.getAttribute('stroke') ?? '', el.getAttribute('style') ?? '', el.getAttribute('stop-color') ?? '');
    }
    if (namesBrandPalette(paints.join(' '))) return true;
  }
  let images = 0;
  for (const img of Array.from(doc.querySelectorAll('img'))) {
    if (images >= MAX_IMAGES) break;
    if (!before(img) || !isPlainLogo(img)) continue;
    images += 1;
    const data = imagePixels(doc, img);
    if (data && hasBrandPalette(data)) return true;
  }
  return false;
}
