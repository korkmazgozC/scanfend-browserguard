// docs/SECURITY.md §4: logs carry no query strings (OIDC code/state), cookies, auth headers or e-mails.
import { randomBytes } from 'node:crypto';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { OpenIdService } from '../../src/auth/oidc.js';
import { loggerOptions } from '../../src/lib/logger.js';
import { buildServer } from '../../src/server.js';
import { FakeConsoleStore } from '../helpers/fake-console-store.js';
import { FakeStore } from '../helpers/fake-store.js';

describe('logger options', () => {
  it('never writes query strings, cookies or authorization headers', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk: Buffer, _enc, done) {
        lines.push(chunk.toString('utf8'));
        done();
      },
    });
    const app = buildServer({
      store: new FakeStore(),
      secretKey: randomBytes(32),
      logger: { ...(loggerOptions('info') as object), stream },
      console: { store: new FakeConsoleStore(), oidc: new OpenIdService([]), publicOrigin: 'https://guard.example.test' },
    });
    await app.inject({
      method: 'GET',
      url: '/api/v1/console/auth/callback?code=SECRETCODE123&state=SECRETSTATE456',
      headers: { cookie: '__Host-sbg_session=SESSIONVALUE789', authorization: 'Device x.AUTHSIG' },
    });
    await app.inject({ method: 'GET', url: '/api/v1/console/me', headers: { cookie: '__Host-sbg_session=SESSIONVALUE789' } });
    await app.close();
    const log = lines.join('');
    expect(log).toContain('/api/v1/console/auth/callback');
    for (const secret of ['SECRETCODE123', 'SECRETSTATE456', 'SESSIONVALUE789', 'AUTHSIG', '?code']) expect(log).not.toContain(secret);
  });
});
