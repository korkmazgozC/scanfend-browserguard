// Report fonts (DejaVu Sans, free license, full Turkish coverage). In the Docker image the build
// copies them next to the bundle (dist/bundle/fonts); in development they come from node_modules.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { ReportFonts } from './pdf.js';

const FILES = { regular: 'DejaVuSans.ttf', bold: 'DejaVuSans-Bold.ttf' } as const;

function locate(file: string): string {
  const bundled = fileURLToPath(new URL(`./fonts/${file}`, import.meta.url));
  // eslint-disable-next-line security/detect-non-literal-fs-filename -- file is one of the constant FILES names, not input
  if (existsSync(bundled)) return bundled;
  return createRequire(import.meta.url).resolve(`dejavu-fonts-ttf/ttf/${file}`);
}

/** Resolves the font files once at startup; throws if they are missing (fail fast, not per request). */
export function reportFontPaths(): ReportFonts {
  return { regular: locate(FILES.regular), bold: locate(FILES.bold) };
}
