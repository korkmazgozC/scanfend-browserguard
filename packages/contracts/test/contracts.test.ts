import { describe, expect, it } from 'vitest';
import { ConsolePlan, DEFAULT_POLICY, DeviceVersions, passwordReuseAction, ReportedVersion, configuredAction, effectiveAction, activeSeats, Event, EventBatch, PLAN_GRACE_MS, Policy, PolicyInput, SEAT_WINDOW_MS, changedSections, planState, seatAllowance, strictestAction } from '../src/index.js';

const base = { id: '7c9e6679-7425-40de-944b-e07fc1f90ae7', type: 'heartbeat', ts: '2026-11-24T10:00:00.000Z' };

describe('Event', () => {
  it('accepts a minimal valid event', () => {
    expect(Event.safeParse(base).success).toBe(true);
  });
  it('rejects unknown fields (content must never be smuggled)', () => {
    expect(Event.safeParse({ ...base, text: 'secret' }).success).toBe(false);
    expect(Event.safeParse({ ...base, url: 'https://x.com/a?b' }).success).toBe(false);
  });
  it('rejects full URLs in domain', () => {
    expect(Event.safeParse({ ...base, domain: 'https://chatgpt.com/c/1' }).success).toBe(false);
    expect(Event.safeParse({ ...base, domain: 'chatgpt.com' }).success).toBe(true);
  });
  it('rejects unknown count keys and over-long reasons', () => {
    expect(Event.safeParse({ ...base, counts: { password: 1 } }).success).toBe(false);
    expect(Event.safeParse({ ...base, overrideReason: 'x'.repeat(201) }).success).toBe(false);
  });
  it('accepts only code-shaped aiTool and errorCode values (BG-001)', () => {
    expect(Event.safeParse({ ...base, aiTool: 'chatgpt' }).success).toBe(true);
    expect(Event.safeParse({ ...base, aiTool: 'free text' }).success).toBe(false);
    expect(Event.safeParse({ ...base, errorCode: 'msg_event:TypeError' }).success).toBe(true);
    expect(Event.safeParse({ ...base, errorCode: 'customer data here' }).success).toBe(false);
    expect(Event.safeParse({ ...base, errorCode: '' }).success).toBe(false);
    expect(Event.safeParse({ ...base, fileMeta: { ext: 'pdf', sizeKb: 1 } }).success).toBe(true);
    expect(Event.safeParse({ ...base, fileMeta: { ext: '', sizeKb: 1 } }).success).toBe(true);
    expect(Event.safeParse({ ...base, fileMeta: { ext: 'x y', sizeKb: 1 } }).success).toBe(false);
  });
  it('limits batches to 1..200 events', () => {
    expect(EventBatch.safeParse({ events: [] }).success).toBe(false);
    expect(EventBatch.safeParse({ events: Array(201).fill(base) }).success).toBe(false);
    expect(EventBatch.safeParse({ events: Array(200).fill(base) }).success).toBe(true);
  });
});

describe('password reuse action (ADR-0031)', () => {
  it('is warn unless the policy says block; other values are refused', () => {
    expect(passwordReuseAction(DEFAULT_POLICY)).toBe('warn');
    const withReuse = (reuse: unknown) => ({ ...DEFAULT_POLICY, password: { ...DEFAULT_POLICY.password, reuse } });
    expect(passwordReuseAction(Policy.parse(withReuse('block')))).toBe('block');
    expect(passwordReuseAction(Policy.parse(withReuse('warn')))).toBe('warn');
    expect(Policy.safeParse(withReuse('monitor')).success).toBe(false);
    // The default policy carries no field, so extensions before 0.9.2 still accept it.
    expect('reuse' in DEFAULT_POLICY.password).toBe(false);
  });
});

describe('device versions (ADR-0030)', () => {
  it('accepts plain version strings only', () => {
    for (const ok of ['0.9.0', '158', '158.0.7000.12', '1.0.0-beta_2']) expect(ReportedVersion.safeParse(ok).success).toBe(true);
    for (const bad of ['', 'unknown version', '.1', 'a\nb', '<x>', 'x'.repeat(33), 1]) expect(ReportedVersion.safeParse(bad).success).toBe(false);
    expect(DeviceVersions.safeParse({ extensionVersion: '0.9.0', other: 'x' }).success).toBe(false);
  });
});

describe('Policy', () => {
  it('default policy is valid', () => {
    expect(Policy.parse(DEFAULT_POLICY)).toEqual(DEFAULT_POLICY);
  });
  it('dlp.oversize is optional (older stored policies stay valid) and only warn|block', () => {
    const dlpWithout: Record<string, unknown> = { ...DEFAULT_POLICY.dlp };
    delete dlpWithout['oversize'];
    expect(Policy.safeParse({ ...DEFAULT_POLICY, dlp: dlpWithout }).success).toBe(true);
    expect(Policy.safeParse({ ...DEFAULT_POLICY, dlp: { ...DEFAULT_POLICY.dlp, oversize: 'warn' } }).success).toBe(true);
    expect(Policy.safeParse({ ...DEFAULT_POLICY, dlp: { ...DEFAULT_POLICY.dlp, oversize: 'monitor' } }).success).toBe(false);
    expect(Policy.safeParse({ ...DEFAULT_POLICY, dlp: { ...DEFAULT_POLICY.dlp, oversize: 'mask' } }).success).toBe(false);
  });
  it('rejects unknown fields', () => {
    expect(Policy.safeParse({ ...DEFAULT_POLICY, remoteScript: 'x' }).success).toBe(false);
  });
  it('picks strictest action, monitor_only downgrades', () => {
    expect(strictestAction(DEFAULT_POLICY, ['tckn', 'card'])).toBe('block');
    expect(strictestAction(DEFAULT_POLICY, [])).toBe('monitor');
  });
  it('warns on secrets by default, also under a policy saved before the type existed (ADR-0017)', () => {
    expect(DEFAULT_POLICY.dlp.actions.secret).toBe('warn');
    const older = { ...DEFAULT_POLICY.dlp.actions };
    delete older.secret;
    const policy = { ...DEFAULT_POLICY, dlp: { ...DEFAULT_POLICY.dlp, actions: older } };
    expect(configuredAction(policy, 'secret')).toBe('warn');
    expect(configuredAction({ ...policy, dlp: { ...policy.dlp, actions: {} } }, 'tckn')).toBe('monitor');
    expect(effectiveAction({ ...policy, mode: 'monitor_only' }, 'secret')).toBe('monitor');
    expect(Event.safeParse({ ...base, counts: { secret: 2 } }).success).toBe(true);
    expect(strictestAction({ ...DEFAULT_POLICY, mode: 'monitor_only' }, ['card'])).toBe('monitor');
  });
});

describe('Drill (ADR-0013)', () => {
  const campaign = '0b6d1d5e-3c1f-4b8e-9a51-6f3a7e2d9c10';
  const drill = { campaign, scenarios: ['login', 'clickfix'] as ('login' | 'clickfix')[], startsAt: '2026-11-25T08:00:00.000Z', endsAt: '2026-12-02T08:00:00.000Z' };

  it('drill events carry only campaign, scenario and outcome', () => {
    const ev = { ...base, type: 'drill', drill: { campaign, scenario: 'login', outcome: 'failed' } };
    expect(Event.safeParse(ev).success).toBe(true);
    expect(Event.safeParse({ ...ev, drill: { ...ev.drill, outcome: 'typed' } }).success).toBe(false);
    expect(Event.safeParse({ ...ev, drill: { ...ev.drill, value: 'x' } }).success).toBe(false);
    expect(Event.safeParse({ ...ev, drill: { ...ev.drill, campaign: 'abc' } }).success).toBe(false);
  });

  it('the policy section is optional; PolicyInput limits campaigns to 14 days with distinct scenarios', () => {
    expect(Policy.safeParse(DEFAULT_POLICY).success).toBe(true);
    expect(PolicyInput.safeParse({ ...DEFAULT_POLICY, drill }).success).toBe(true);
    expect(PolicyInput.safeParse({ ...DEFAULT_POLICY, drill: { ...drill, scenarios: [] } }).success).toBe(false);
    expect(PolicyInput.safeParse({ ...DEFAULT_POLICY, drill: { ...drill, scenarios: ['login', 'login'] } }).success).toBe(false);
    expect(PolicyInput.safeParse({ ...DEFAULT_POLICY, drill: { ...drill, endsAt: drill.startsAt } }).success).toBe(false);
    expect(PolicyInput.safeParse({ ...DEFAULT_POLICY, drill: { ...drill, endsAt: '2026-12-09T08:00:01.000Z' } }).success).toBe(false);
    expect(changedSections(DEFAULT_POLICY, { ...DEFAULT_POLICY, drill })).toEqual(['drill']);
  });
});

describe('Plans (ADR-0014)', () => {
  const DAY = 24 * 60 * 60_000;
  const end = new Date('2027-01-01T00:00:00Z');

  it('allows 10 % over the seat limit, at least 2 devices', () => {
    expect(seatAllowance(1)).toBe(3);
    expect(seatAllowance(10)).toBe(12);
    expect(seatAllowance(25)).toBe(28);
    expect(seatAllowance(250)).toBe(275);
    expect(seatAllowance(251)).toBe(277);
  });

  it('derives the plan state: no plan is unlimited, then active, 14 days grace, expired', () => {
    expect(planState(null, end.getTime())).toBe('unlimited');
    expect(planState({ endsAt: end }, end.getTime() - 1)).toBe('active');
    expect(planState({ endsAt: end }, end.getTime())).toBe('grace');
    expect(planState({ endsAt: end }, end.getTime() + PLAN_GRACE_MS - 1)).toBe('grace');
    expect(planState({ endsAt: end }, end.getTime() + PLAN_GRACE_MS)).toBe('expired');
    expect(PLAN_GRACE_MS).toBe(14 * DAY);
    expect(SEAT_WINDOW_MS).toBe(30 * DAY);
  });

  it('counts seats per user: one e-mail (any case) is one seat, a device without e-mail is its own', () => {
    const now = Date.parse('2026-11-25T00:00:00Z');
    const d = (id: string, userEmail: string | null, seenDaysAgo: number, revoked = false) => ({
      id,
      userEmail,
      enrolledAt: new Date(now - 60 * DAY),
      lastSeenAt: new Date(now - seenDaysAgo * DAY),
      revokedAt: revoked ? new Date(now) : null,
    });
    expect(
      activeSeats(
        [
          d('1', 'ayse@corp.example', 1),
          d('2', 'Ayse@Corp.example', 2), // her Edge
          d('3', null, 1),
          d('4', null, 1),
          d('5', 'mehmet@corp.example', 31), // not seen for 31 days
          d('6', 'can@corp.example', 1, true), // revoked
        ],
        now,
      ),
    ).toBe(3);
  });

  it('console plan response is strict', () => {
    const ok = { state: 'unlimited', plan: null, seatLimit: null, seatAllowance: null, activeSeats: 3, startsAt: null, endsAt: null, graceEndsAt: null };
    expect(ConsolePlan.safeParse(ok).success).toBe(true);
    expect(ConsolePlan.safeParse({ ...ok, tenantId: 'x' }).success).toBe(false);
    expect(ConsolePlan.safeParse({ ...ok, seatLimit: 0 }).success).toBe(false);
  });
});
