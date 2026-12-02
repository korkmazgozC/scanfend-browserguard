import { mask, scan } from './scan.js';

/** Eight or more digits, optionally separated by single spaces or dashes (dates keep their dots). */
const DIGIT_RUN = /\d(?:[ -]?\d){7,}/g;

/**
 * The free-text override reason is the only user-written text an event may carry. It must not
 * carry the data it justifies: detected values are masked, and so is any long digit run, valid
 * checksum or not, so the field cannot be used as a numeric side channel. Used on the device and
 * again on the server (defence in depth, pentest finding BG-001).
 */
export function redactReason(text: string): string {
  return mask(text, scan(text).matches).replace(DIGIT_RUN, (run) => run.replace(/\d/g, '*'));
}
