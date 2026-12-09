// Turkish brand logos recognised by their shape (ADR-0010, docs/TESPIT-OLCUMU.md). A copied page
// can leave the brand out of its title and host and show it only as a picture. Each picture above
// the sensitive field is reduced, on the device, to a 16×16 grid of brightness values and compared
// with the grids of the official logos below. Only those grids ship with the extension, not the
// logos; nothing is fetched and no picture leaves the page.
import { imagePixels, isPlainLogo } from './brand-logo.js';
import { TR_LOGOS } from './tr-logo-data.js';

export const GRID = 16;
const SIDE = 64; // imagePixels() draws every picture into SIDE×SIDE
const CELL = SIDE / GRID;
/** A picture with less contrast than this is a flat fill, not a logo. */
const MIN_RANGE = 6;
/** Mean difference per cell (0–15 scale) below which two grids are the same picture. */
export const MAX_DISTANCE = 0.9;
/** …and below this share of the logo's own ink, so that a sparse logo is not matched by a blank picture. */
export const MAX_INK_SHARE = 0.3;
/** Largest relative difference between the picture's width/height ratio and the logo's. */
export const MAX_RATIO_DRIFT = 0.12;

function grid(rgba: ArrayLike<number>, onWhite: boolean): string | undefined {
  let out = '';
  let min = 15;
  let max = 0;
  for (let cy = 0; cy < GRID; cy++) {
    for (let cx = 0; cx < GRID; cx++) {
      let sum = 0;
      for (let y = 0; y < CELL; y++) {
        for (let x = 0; x < CELL; x++) {
          const i = ((cy * CELL + y) * SIDE + cx * CELL + x) * 4;
          const a = (rgba[i + 3] ?? 0) / 255;
          const light = 0.299 * (rgba[i] ?? 0) + 0.587 * (rgba[i + 1] ?? 0) + 0.114 * (rgba[i + 2] ?? 0);
          // A white mark made for a coloured header is read as its dark twin: light ink over black, inverted.
          sum += onWhite ? light * a + 255 * (1 - a) : 255 - light * a;
        }
      }
      const v = Math.round(sum / (CELL * CELL) / 17);
      min = Math.min(min, v);
      max = Math.max(max, v);
      out += v.toString(16);
    }
  }
  return max - min >= MIN_RANGE ? out : undefined;
}

/**
 * The brightness grid of SIDE×SIDE RGBA pixels over a white background, one hex digit per cell;
 * undefined for a wrong size or a picture without contrast.
 */
export function logoSignature(rgba: ArrayLike<number>): string | undefined {
  if (rgba.length !== SIDE * SIDE * 4) return undefined;
  return grid(rgba, true) ?? grid(rgba, false);
}

/** Mean difference per cell between two grids; Infinity when either is not a grid. */
export function signatureDistance(a: string, b: string): number {
  if (a.length !== GRID * GRID || b.length !== GRID * GRID) return Infinity;
  let sum = 0;
  for (let i = 0; i < a.length; i++) {
    const d = parseInt(a.charAt(i), 16) - parseInt(b.charAt(i), 16);
    if (Number.isNaN(d)) return Infinity;
    sum += Math.abs(d);
  }
  return sum / a.length;
}

export interface LogoShape {
  /** Brand id in the Turkish brand catalog (tr-brands.ts). */
  brand: string;
  /** Width / height of the official logo. */
  ratio: number;
  signature: string;
}

/** Mean darkness per cell of a grid. */
const ink = (signature: string) => signatureDistance(signature, 'f'.repeat(GRID * GRID));

/** The brand whose logo has this grid and proportions. */
export function matchLogo(signature: string, ratio: number, logos: readonly LogoShape[] = TR_LOGOS): string | undefined {
  let best: { brand: string; distance: number } | undefined;
  for (const logo of logos) {
    if (Math.abs(ratio - logo.ratio) / logo.ratio > MAX_RATIO_DRIFT) continue;
    const distance = signatureDistance(signature, logo.signature);
    if (distance <= Math.min(MAX_DISTANCE, MAX_INK_SHARE * ink(logo.signature)) && (!best || distance < best.distance)) best = { brand: logo.brand, distance };
  }
  return best?.brand;
}

const MAX_IMAGES = 8;

/**
 * The one Turkish brand whose logo is shown above the given field, outside links, buttons,
 * navigation and the footer. Logos of two brands (a checkout that lists banks) name nobody.
 */
export function shownTrLogo(doc: Document, field: Element, logos: readonly LogoShape[] = TR_LOGOS): string | undefined {
  const found = new Set<string>();
  let images = 0;
  for (const img of Array.from(doc.querySelectorAll('img'))) {
    if (images >= MAX_IMAGES) break;
    if ((field.compareDocumentPosition(img) & 2) === 0 || !isPlainLogo(img)) continue; // 2: DOCUMENT_POSITION_PRECEDING
    images += 1;
    const data = imagePixels(doc, img);
    const signature = data && logoSignature(data);
    if (!signature) continue;
    const brand = matchLogo(signature, img.naturalWidth / img.naturalHeight, logos);
    if (brand) found.add(brand);
  }
  return found.size === 1 ? [...found][0] : undefined;
}
