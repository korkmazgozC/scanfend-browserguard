// KVKK compliance evidence pack (ADR-0012): model and TR/EN content.
import { DEFAULT_POLICY, type Policy } from '@sbg/contracts';
import { describe, expect, it } from 'vitest';
import { complianceBlocks } from '../../src/compliance/blocks.js';
import { buildCompliance, type ComplianceRaw } from '../../src/compliance/model.js';
import { blocksText } from '../../src/report/blocks.js';

const RANGE = { from: '2026-10-27', to: '2026-11-25' };
const AT = new Date('2026-11-25T09:30:00.000Z');

function raw(over: Partial<ComplianceRaw> = {}): ComplianceRaw {
  return {
    tenantName: 'Demo A.Ş.',
    policyChangedAfter: false,
    policy: { ...DEFAULT_POLICY, version: 7, dlp: { ...DEFAULT_POLICY.dlp, actions: { ...DEFAULT_POLICY.dlp.actions, tckn: 'mask' } } },
    devices: { active: 40, quiet: 2, stale: 1, revoked: 3 },
    reportingDevices: 41,
    policyChanges: [
      { version: 6, ts: new Date('2026-11-02T08:00:00Z'), actor: 'ayse@demo.example', changes: ['dlp'] },
      { version: 7, ts: new Date('2026-11-20T08:00:00Z'), actor: null, changes: ['bec', 'clickfix'] },
    ],
    chainBrokenAt: null,
    events: [
      { type: 'dlp', action: 'block', messaging: false, count: 5 },
      { type: 'dlp', action: 'mask', messaging: false, count: 3 },
      { type: 'dlp', action: 'block', messaging: true, count: 2 },
      { type: 'phishing_warn', action: 'warn', messaging: false, count: 4 },
      { type: 'phishing_block', action: '', messaging: false, count: 1 },
      { type: 'clickfix', action: 'block', messaging: false, count: 2 },
      { type: 'password_reuse', action: 'warn', messaging: false, count: 1 },
      { type: 'bec_warn', action: 'warn', messaging: false, count: 6 },
    ],
    dlp: [
      { type: 'card', action: 'block', count: 7 },
      { type: 'tckn', action: 'mask', count: 3 },
      { type: 'iban', action: 'warn_override', count: 1 },
    ],
    ...over,
  };
}

describe('buildCompliance', () => {
  it('maps each technical measure to its state at the end of the period and its evidence', () => {
    const m = buildCompliance(raw(), RANGE, AT);
    const by = Object.fromEntries(m.measures.map((x) => [x.key, x]));
    expect(by.dlp_ai).toMatchObject({ on: true, evidence: 8 });
    expect(by.dlp_messaging).toMatchObject({ on: true, evidence: 2 });
    expect(by.masking).toMatchObject({ on: true, evidence: 3 });
    expect(by.phishing).toMatchObject({ on: true, evidence: 5 });
    expect(by.clickfix).toMatchObject({ on: true, evidence: 2 });
    expect(by.password).toMatchObject({ on: true, evidence: 1 });
    expect(by.bec).toMatchObject({ on: true, evidence: 6 });
    expect(by.audit).toMatchObject({ on: true, evidence: 2 });
    expect(m.dlpMatrix.find((r) => r.type === 'card')?.counts.block).toBe(7);
    expect(m.dlpMatrix.find((r) => r.type === 'iban')?.counts.warn_override).toBe(1);
  });

  it('reflects switched-off measures, a broken audit chain and an unreadable policy', () => {
    const policy: Policy = {
      ...DEFAULT_POLICY,
      dlp: { ...DEFAULT_POLICY.dlp, messaging: false, actions: { ...DEFAULT_POLICY.dlp.actions, tckn: 'warn', iban: 'warn' } },
      bec: { enabled: false },
      phishing: { ...DEFAULT_POLICY.phishing, enabled: false },
    };
    const m = buildCompliance(raw({ policy, chainBrokenAt: 12 }), RANGE, AT);
    const on = Object.fromEntries(m.measures.map((x) => [x.key, x.on]));
    expect(on).toMatchObject({ dlp_messaging: false, masking: false, bec: false, phishing: false, audit: false });
    expect(m.chainBrokenAt).toBe(12);
    expect(buildCompliance(raw({ policy: { nope: 1 } }), RANGE, AT).policy).toEqual(DEFAULT_POLICY);
  });
});

describe('KVKK pack content', () => {
  it('has the four sections in TR and EN with counts only and every placeholder filled', () => {
    for (const lang of ['tr', 'en'] as const) {
      const text = blocksText(complianceBlocks(buildCompliance(raw(), RANGE, AT), lang));
      for (const part of lang === 'tr'
        ? ['KVKK Uyum Kanıt Paketi', 'Demo A.Ş.', '1. Teknik tedbirler', '2. Politika geçmişi ve denetim kaydı', '3. Olay özetleri', '4. Kapsama ve veri minimizasyonu', 'Veri kaybı önleme', 'hukuki görüş değildir']
        : ['KVKK Compliance Evidence Pack', 'Demo A.Ş.', '1. Technical measures', '2. Policy history and audit log', '3. Event summary', '4. Coverage and data minimisation', 'Data loss prevention', 'not legal advice']) {
        expect(text, part).toContain(part);
      }
      expect(text).not.toMatch(/\{\d\}/);
    }
  });

  it('names who changed the policy (owner decision) and states the audit chain result', () => {
    const tr = blocksText(complianceBlocks(buildCompliance(raw(), RANGE, AT), 'tr'));
    expect(tr).toContain('ayse@demo.example');
    expect(tr).toContain('IBAN dolandırıcılığı, ClickFix');
    expect(tr).toContain('Hash zinciri doğrulandı');
    const broken = blocksText(complianceBlocks(buildCompliance(raw({ chainBrokenAt: 12 }), RANGE, AT), 'tr'));
    expect(broken).toContain('12');
    expect(broken).toMatch(/zincir.*bozuk/i);
  });

  it('warns that monitor-only mode does not block', () => {
    const m = buildCompliance(raw({ policy: { ...DEFAULT_POLICY, mode: 'monitor_only' } }), RANGE, AT);
    expect(blocksText(complianceBlocks(m, 'tr'))).toContain('Yalnızca izle');
  });
});
