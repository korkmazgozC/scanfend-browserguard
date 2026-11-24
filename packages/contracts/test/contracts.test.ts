import { describe, expect, it } from 'vitest';
import { DEFAULT_POLICY, Event, EventBatch, Policy, PolicyInput, changedSections, strictestAction } from '../src/index.js';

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
  it('limits batches to 1..200 events', () => {
    expect(EventBatch.safeParse({ events: [] }).success).toBe(false);
    expect(EventBatch.safeParse({ events: Array(201).fill(base) }).success).toBe(false);
    expect(EventBatch.safeParse({ events: Array(200).fill(base) }).success).toBe(true);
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
