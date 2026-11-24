// Daily maintenance runner (dist/maintenance.js): scheduling and logging. The SQL itself
// (events_maintenance: partitions + 90-day purge) is covered by the integration test.
import { describe, expect, it } from 'vitest';
import { DAY_MS, RETRY_MS, maintenanceTick, runEventsMaintenance, startMaintenanceLoop } from '../../src/cli/maintenance.js';

describe('runEventsMaintenance', () => {
  it('calls events_maintenance() and returns the deleted row count as a number', async () => {
    const seen: string[] = [];
    const n = await runEventsMaintenance({
      query: async (sql: string) => {
        seen.push(sql);
        return { rows: [{ deleted: '42' }] };
      },
    });
    expect(n).toBe(42);
    expect(seen).toEqual(['SELECT events_maintenance()::text AS deleted']);
  });

  it('treats a missing or null result as zero', async () => {
    expect(await runEventsMaintenance({ query: async () => ({ rows: [] }) })).toBe(0);
    expect(await runEventsMaintenance({ query: async () => ({ rows: [{ deleted: null }] }) })).toBe(0);
  });
});

describe('maintenanceTick', () => {
  it('logs the deleted count and schedules the next run in a day', async () => {
    const lines: string[] = [];
    const delay = await maintenanceTick({ run: async () => 7, log: (l) => lines.push(l) });
    expect(delay).toBe(DAY_MS);
    expect(lines).toEqual(['maintenance ok deleted=7']);
  });

  it('on failure logs only the error code (no message text) and retries in an hour', async () => {
    const lines: string[] = [];
    const err = Object.assign(new Error('password authentication failed for user "secret-user"'), { code: '28P01' });
    const delay = await maintenanceTick({
      run: async () => {
        throw err;
      },
      log: (l) => lines.push(l),
    });
    expect(delay).toBe(RETRY_MS);
    expect(lines).toEqual(['maintenance failed code=28P01']);
    expect(lines.join('')).not.toContain('secret-user');
  });

  it('uses a generic code for errors without one', async () => {
    const lines: string[] = [];
    await maintenanceTick({ run: () => Promise.reject(new Error('boom')), log: (l) => lines.push(l) });
    expect(lines).toEqual(['maintenance failed code=unknown']);
  });
});

describe('startMaintenanceLoop', () => {
  it('runs immediately, then reschedules with the delay each tick returns', async () => {
    const delays: number[] = [];
    const pending: Array<() => void> = [];
    let calls = 0;
    startMaintenanceLoop({
      run: async () => {
        calls += 1;
        if (calls === 2) throw new Error('db down');
        return 0;
      },
      log: () => undefined,
      schedule: (fn, ms) => {
        delays.push(ms);
        pending.push(fn);
      },
    });
    // First run is scheduled at once.
    expect(delays).toEqual([0]);
    for (let i = 0; i < 3; i++) {
      pending.shift()?.();
      await new Promise((r) => setTimeout(r, 0));
    }
    expect(calls).toBe(3);
    expect(delays).toEqual([0, DAY_MS, RETRY_MS, DAY_MS]);
  });
});
