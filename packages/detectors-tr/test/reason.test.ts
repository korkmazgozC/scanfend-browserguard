// Test data: only generated vectors from docs/DETECTORS.md.
import { describe, expect, it } from 'vitest';
import { redactReason } from '../src/index.js';

describe('redactReason', () => {
  it('keeps an ordinary reason unchanged', () => {
    expect(redactReason('Müşteri onayı var')).toBe('Müşteri onayı var');
  });

  it('masks detected personal data', () => {
    expect(redactReason('kart 4969653287101221 onaylı')).toBe(`kart ${'*'.repeat(16)} onaylı`);
    expect(redactReason('IBAN TR820082101034131647525534')).not.toContain('8200821');
  });

  it('masks long digit runs even when no checksum matches (no covert numeric channel)', () => {
    expect(redactReason('müşteri 12345678901 gönderildi')).toBe(`müşteri ${'*'.repeat(11)} gönderildi`);
    expect(redactReason('no 4969 6532 8710 1222')).toBe('no **** **** **** ****');
    expect(redactReason('ref 1234-5678')).toBe('ref ****-****');
  });

  it('keeps short numbers such as dates and ticket ids', () => {
    expect(redactReason('talep 4521, 02.12.2026')).toBe('talep 4521, 02.12.2026');
  });
});
