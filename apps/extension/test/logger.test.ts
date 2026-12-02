import { Event } from '@sbg/contracts';
import { describe, expect, it } from 'vitest';
import { errorCode } from '../src/shared/logger.js';

describe('errorCode', () => {
  it('always yields a code the event schema accepts', () => {
    class Weird extends Error {
      override name = 'Bad name with spaces/ünicode';
    }
    for (const err of [new TypeError('x'), new Weird('x'), 'plain string', null]) {
      const code = errorCode('msg_event', err);
      expect(code).toMatch(/^[A-Za-z0-9_.:-]{1,64}$/);
      const parsed = Event.safeParse({ id: crypto.randomUUID(), type: 'error', ts: new Date().toISOString(), errorCode: code });
      expect(parsed.success).toBe(true);
    }
    expect(errorCode('enroll', new TypeError('x'))).toBe('enroll:TypeError');
  });
});
