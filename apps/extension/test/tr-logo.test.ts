// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { TR_BRANDS } from '../src/shared/tr-brands.js';
import { GRID, MAX_DISTANCE, type LogoShape, logoSignature, matchLogo, shownTrLogo, signatureDistance } from '../src/content/tr-logo.js';
import { TR_LOGOS } from '../src/content/tr-logo-data.js';

const SIDE = 64;
type Paint = (x: number, y: number) => [number, number, number, number];

function image(paint: Paint): Uint8ClampedArray {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) data.set(paint(x, y), (y * SIDE + x) * 4);
  return data;
}
const WHITE: [number, number, number, number] = [255, 255, 255, 255];
const BLACK: [number, number, number, number] = [0, 0, 0, 255];
const CLEAR: [number, number, number, number] = [0, 0, 0, 0];
/** A picture that shows a grid as grey squares, the way the e2e test draws one. */
const fromSignature = (signature: string) =>
  image((x, y) => {
    const v = parseInt(signature.charAt(Math.floor(y / 4) * GRID + Math.floor(x / 4)), 16) * 17;
    return [v, v, v, 255];
  });
const leftHalf: Paint = (x) => (x < 32 ? BLACK : WHITE);

describe('logoSignature', () => {
  it('reduces a picture to one hex digit per cell', () => {
    const s = logoSignature(image(leftHalf));
    expect(s).toHaveLength(GRID * GRID);
    expect(s?.slice(0, GRID)).toBe('00000000ffffffff');
  });

  it('reads transparent pixels as the white page behind them', () => {
    expect(logoSignature(image((x) => (x < 32 ? BLACK : CLEAR)))).toBe(logoSignature(image(leftHalf)));
  });

  it('reads a white mark on a transparent background as its dark twin', () => {
    expect(logoSignature(image((x) => (x < 32 ? WHITE : CLEAR)))).toBe(logoSignature(image(leftHalf)));
  });

  it('has nothing to say about a flat fill, an empty picture or a wrong size', () => {
    expect(logoSignature(image(() => WHITE))).toBeUndefined();
    expect(logoSignature(image(() => [200, 30, 30, 255]))).toBeUndefined();
    expect(logoSignature(image(() => CLEAR))).toBeUndefined();
    expect(logoSignature(new Uint8ClampedArray(16))).toBeUndefined();
    expect(logoSignature({ length: SIDE * SIDE * 4 })).toBeUndefined(); // no pixels: read as transparent
  });
});

describe('signatureDistance', () => {
  const a = 'f'.repeat(256);
  it('is the mean difference per cell', () => {
    expect(signatureDistance(a, a)).toBe(0);
    expect(signatureDistance(a, '0'.repeat(256))).toBe(15);
    expect(signatureDistance(a, `e${'f'.repeat(255)}`)).toBeCloseTo(1 / 256);
  });
  it('is infinite for anything that is not a grid', () => {
    expect(signatureDistance(a, 'fff')).toBe(Infinity);
    expect(signatureDistance('fff', a)).toBe(Infinity);
    expect(signatureDistance(a, `x${'f'.repeat(255)}`)).toBe(Infinity);
  });
});

describe('matchLogo', () => {
  const half = logoSignature(image(leftHalf)) ?? '';
  const sparse = `0${'f'.repeat(255)}`; // one dark cell
  const logos: LogoShape[] = [
    { brand: 'half', ratio: 2, signature: half },
    { brand: 'sparse', ratio: 2, signature: sparse },
  ];

  it('names the brand of the same picture with the same proportions', () => {
    expect(matchLogo(half, 2, logos)).toBe('half');
    expect(matchLogo(half, 2.2, logos)).toBe('half');
    expect(matchLogo(half, 1.8, logos)).toBe('half');
  });

  it('tolerates a slightly different copy', () => {
    const copy = logoSignature(image((x) => (x < 32 ? [12, 12, 12, 255] : [250, 250, 250, 255]))) ?? '';
    expect(signatureDistance(copy, half)).toBeGreaterThan(0);
    expect(matchLogo(copy, 2, logos)).toBe('half');
  });

  it('refuses other proportions and other pictures', () => {
    expect(matchLogo(half, 3, logos)).toBeUndefined();
    expect(matchLogo(half, 1, logos)).toBeUndefined();
    expect(matchLogo(logoSignature(image((x) => (x < 16 ? BLACK : WHITE))) ?? '', 2, logos)).toBeUndefined();
  });

  it('does not take a nearly blank picture for a sparse logo', () => {
    const dot = `${'f'.repeat(255)}0`;
    expect(signatureDistance(dot, sparse)).toBeLessThan(MAX_DISTANCE);
    expect(matchLogo(dot, 2, logos)).toBeUndefined();
    expect(matchLogo(sparse, 2, logos)).toBe('sparse');
  });

  it('picks the closest of two candidates', () => {
    const near: LogoShape = { brand: 'near', ratio: 2, signature: `e${half.slice(1)}` };
    expect(matchLogo(half, 2, [near, { brand: 'half', ratio: 2, signature: half }])).toBe('half');
    expect(matchLogo(half, 2, [{ brand: 'half', ratio: 2, signature: half }, near])).toBe('half');
  });
});

describe('the shipped logo grids', () => {
  it('belong to brands of the catalog, one grid each', () => {
    const ids = TR_LOGOS.map((l) => l.brand);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.length).toBeGreaterThanOrEqual(10);
    for (const id of ids) expect(TR_BRANDS.some((b) => b.id === id)).toBe(true);
    for (const l of TR_LOGOS) expect(l.signature).toMatch(/^[0-9a-f]{256}$/);
  });

  it('are recognised from a picture of the grid, and only as their own brand', () => {
    for (const logo of TR_LOGOS) {
      const seen = logoSignature(fromSignature(logo.signature)) ?? '';
      expect(matchLogo(seen, logo.ratio)).toBe(logo.brand);
      for (const other of TR_LOGOS) {
        if (other !== logo) expect(matchLogo(seen, other.ratio, [other])).toBeUndefined();
      }
    }
  });
});

describe('shownTrLogo', () => {
  // The pixel path needs a real canvas (covered in the Playwright suite); here the page logic.
  const half = logoSignature(image(leftHalf)) ?? '';
  const other = logoSignature(image((_x, y) => (y < 32 ? BLACK : WHITE))) ?? '';
  const logos: LogoShape[] = [
    { brand: 'half', ratio: 1, signature: half },
    { brand: 'other', ratio: 1, signature: other },
  ];
  const pictures: Record<string, Uint8ClampedArray> = { half: image(leftHalf), other: image((_x, y) => (y < 32 ? BLACK : WHITE)), flat: image(() => WHITE) };

  function page(body: string): { doc: Document; field: Element } {
    const doc = new DOMParser().parseFromString(`<body>${body}</body>`, 'text/html');
    for (const img of Array.from(doc.querySelectorAll('img'))) {
      Object.defineProperties(img, { complete: { value: true }, naturalWidth: { value: 64 }, naturalHeight: { value: 64 } });
    }
    const real = doc.createElement.bind(doc);
    doc.createElement = ((tag: string) => {
      if (tag !== 'canvas') return real(tag);
      let drawn = '';
      return {
        getContext: () => ({
          drawImage: (img: Element) => {
            drawn = img.getAttribute('data-p') ?? '';
          },
          getImageData: () => ({ data: pictures[drawn] }),
        }),
      };
    }) as typeof doc.createElement;
    const field = doc.querySelector('input');
    if (!field) throw new Error('no field');
    return { doc, field };
  }
  const shown = (body: string) => {
    const { doc, field } = page(body);
    return shownTrLogo(doc, field, logos);
  };

  it('names the one brand pictured above the field', () => {
    expect(shown('<img data-p="half"><input>')).toBe('half');
    expect(shown('<img data-p="flat"><img data-p="half"><img data-p="half"><input>')).toBe('half');
  });

  it('ignores pictures after the field, in links, navigation and the footer', () => {
    expect(shown('<input><img data-p="half">')).toBeUndefined();
    expect(shown('<a href="/"><img data-p="half"></a><input>')).toBeUndefined();
    expect(shown('<nav><img data-p="half"></nav><input>')).toBeUndefined();
  });

  it('names nobody when two brands are pictured (a checkout that lists banks)', () => {
    expect(shown('<img data-p="half"><img data-p="other"><input>')).toBeUndefined();
  });

  it('looks at a limited number of pictures', () => {
    expect(shown(`${'<img data-p="flat">'.repeat(8)}<img data-p="half"><input>`)).toBeUndefined();
  });

  it('uses the shipped grids by default', () => {
    const { doc, field } = page('<img data-p="half"><input>');
    expect(shownTrLogo(doc, field)).toBeUndefined();
  });
});
