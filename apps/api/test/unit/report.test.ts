// S4-03 Shadow AI report: model, recommendations, TR/EN content and PDF output.
import { writeFileSync } from 'node:fs';
import { DEFAULT_POLICY, type Policy } from '@sbg/contracts';
import { describe, expect, it } from 'vitest';
import { blocksText, reportBlocks } from '../../src/report/blocks.js';
import { reportFontPaths } from '../../src/report/fonts.js';
import { buildReport, resolveRange, type ReportRaw } from '../../src/report/model.js';
import { renderPdf } from '../../src/report/pdf.js';

const XSS = '<script>alert(1)</script>';
const RANGE = { from: '2026-11-11', to: '2026-11-24' };
const AT = new Date('2026-11-24T09:30:00.000Z');

function raw(over: Partial<ReportRaw> = {}): ReportRaw {
  return {
    tenantName: 'Demo A.Ş.',
    policy: { ...DEFAULT_POLICY, version: 3, mode: 'monitor_only' },
    devices: 42,
    users: 38,
    aiUsage: [
      { tool: 'gemini', users: 7, visits: 40 },
      { tool: 'chatgpt', users: 25, visits: 310 },
      { tool: 'deepseek', users: 2, visits: 9 },
    ],
    dlp: [
      { tool: 'chatgpt', type: 'tckn', count: 12 },
      { tool: 'chatgpt', type: 'card', count: 2 },
      { tool: 'gemini', type: 'iban', count: 3 },
    ],
    dlpActions: [
      { key: 'monitor', count: 15 },
      { key: 'block', count: 1 },
    ],
    extensions: [
      { extId: 'a'.repeat(32), name: XSS, risk: 85, devices: 3, permissions: ['tabs', '<all_urls>', 'cookies', 'storage'] },
      { extId: 'b'.repeat(32), name: 'Çeviri Yardımcısı ğüşıöç', risk: 40, devices: 12, permissions: ['https://*.example.com/*'] },
    ],
    clickfix: { total: 2, domains: [{ key: 'verify-human.example', count: 2 }] },
    passwordReuse: { total: 1, domains: [{ key: 'forum.example', count: 1 }] },
    ...over,
  };
}

describe('buildReport', () => {
  it('orders tools by visits, marks approval and totals sensitive data per tool', () => {
    const policy: Policy = { ...DEFAULT_POLICY, dlp: { ...DEFAULT_POLICY.dlp, allowedAiTools: ['gemini'] } };
    const m = buildReport(raw({ policy }), RANGE, AT);
    expect(m.aiTools.map((t) => [t.name, t.approved])).toEqual([
      ['ChatGPT', false],
      ['Google Gemini', true],
      ['DeepSeek', false],
    ]);
    expect(m.dlpByTool.map((r) => [r.tool, r.total])).toEqual([
      ['chatgpt', 14],
      ['gemini', 3],
    ]);
    expect(m.dlpTotals).toEqual({ tckn: 12, vkn: 0, iban: 3, card: 2, email_bulk: 0, phone_bulk: 0, secret: 0 });
  });

  it('lists messaging apps (ADR-0011) by name, marked as messaging, and never as AI tools', () => {
    const m = buildReport(raw({ dlp: [...raw().dlp, { tool: 'web.whatsapp.com', type: 'iban', count: 5 }] }), RANGE, AT);
    expect(m.dlpByTool.find((r) => r.tool === 'web.whatsapp.com')).toMatchObject({ name: 'WhatsApp', messaging: true, total: 5 });
    expect(m.dlpByTool.find((r) => r.tool === 'chatgpt')?.messaging).toBe(false);
    expect(m.aiTools.map((t) => t.tool)).not.toContain('web.whatsapp.com');
    const tr = blocksText(reportBlocks(m, 'tr'));
    const en = blocksText(reportBlocks(m, 'en'));
    expect(tr).toContain('WhatsApp (mesajlaşma)');
    expect(en).toContain('WhatsApp (messaging)');
  });

  it('suggests enforce, stricter actions only for data types seen, and ClickFix block', () => {
    const m = buildReport(raw(), RANGE, AT);
    expect(m.mode).toBe('monitor_only');
    expect(m.suggestedPolicy.mode).toBe('enforce');
    expect(m.suggestedPolicy.dlp.actions).toEqual({ ...DEFAULT_POLICY.dlp.actions, tckn: 'mask', iban: 'mask', card: 'block' });
    expect(m.suggestedPolicy.clickfix).toEqual({ enabled: true, action: 'block' });
    expect(m.suggestedPolicy.phishing.blocklistVersion).toBe(DEFAULT_POLICY.phishing.blocklistVersion);
    expect(m.recommendations.map((r) => r.key)).toEqual([
      'rec_enforce',
      'rec_card_block',
      'rec_identity_mask',
      'rec_approve_tool',
      'rec_unapproved_tools',
      'rec_password',
      'rec_clickfix',
      'rec_extensions',
    ]);
  });

  it('never weakens an action the admin already made stricter', () => {
    const policy: Policy = { ...DEFAULT_POLICY, dlp: { ...DEFAULT_POLICY.dlp, actions: { ...DEFAULT_POLICY.dlp.actions, tckn: 'block' } } };
    expect(buildReport(raw({ policy }), RANGE, AT).suggestedPolicy.dlp.actions.tckn).toBe('block');
  });

  it('an empty period yields a single "no findings" recommendation', () => {
    const empty = raw({
      policy: DEFAULT_POLICY,
      aiUsage: [],
      dlp: [],
      dlpActions: [],
      extensions: [],
      clickfix: { total: 0, domains: [] },
      passwordReuse: { total: 0, domains: [] },
    });
    expect(buildReport(empty, RANGE, AT).recommendations).toEqual([{ key: 'rec_no_findings', params: [] }]);
  });

  it('falls back to the default policy when the stored one is invalid', () => {
    expect(buildReport(raw({ policy: { nope: true } }), RANGE, AT).currentPolicy).toEqual(DEFAULT_POLICY);
  });
});

describe('resolveRange', () => {
  const now = Date.parse('2026-11-24T21:30:00.000Z'); // already 25 Nov in Istanbul (UTC+3)
  it('defaults to the last 14 Istanbul days including today', () => {
    expect(resolveRange({}, now)).toEqual({ from: '2026-11-12', to: '2026-11-25' });
  });
  it('accepts valid ranges up to 90 days and rejects the rest', () => {
    expect(resolveRange({ from: '2026-09-01', to: '2026-11-24' }, now)).toEqual({ from: '2026-09-01', to: '2026-11-24' });
    for (const bad of [
      { from: '2026-08-01', to: '2026-11-24' }, // > 90 days
      { from: '2026-08-01', to: '2026-08-10' }, // older than the retention period: nothing left to report
      { from: '2026-11-20', to: '2026-11-10' },
      { from: '2026-11-20', to: '2026-11-26' }, // future
      { from: '2026-02-30', to: '2026-03-02' },
      { from: '24.11.2026' },
      { from: "2026-11-01'; DROP" },
    ]) {
      expect(resolveRange(bad, now), JSON.stringify(bad)).toBeNull();
    }
  });
});

describe('report content', () => {
  it('has the six PRD parts in TR and EN, counts only, hostile names as text', () => {
    for (const lang of ['tr', 'en'] as const) {
      const text = blocksText(reportBlocks(buildReport(raw(), RANGE, AT), lang));
      for (const part of lang === 'tr'
        ? ['Gölge AI Raporu', 'Demo A.Ş.', '1. Kullanılan yapay zeka araçları', '2. Hassas veri denemeleri', '3. Riskli eklentiler', '4. ClickFix ve şifre tekrarı', '5. Öneriler']
        : ['Shadow AI Report', 'Demo A.Ş.', '1. AI tools in use', '2. Sensitive data attempts', '3. Risky extensions', '4. ClickFix and password reuse', '5. Recommendations']) {
        expect(text, part).toContain(part);
      }
      expect(text).toContain(XSS);
      expect(text).not.toMatch(/@/); // no e-mail addresses anywhere
      expect(text).not.toMatch(/\{\d\}/); // every placeholder substituted
    }
    const tr = blocksText(reportBlocks(buildReport(raw(), RANGE, AT), 'tr'));
    expect(tr).toContain('11 Kasım 2026 – 24 Kasım 2026');
    expect(tr).toContain('<all_urls>, cookies, tabs');
  });
});

describe('PDF', () => {
  it('renders a valid multi-page A4 PDF with the font embedded', async () => {
    const lang = 'tr' as const;
    const blocks = reportBlocks(buildReport(raw(), RANGE, AT), lang);
    const pdf = await renderPdf(blocks, {
      fonts: reportFontPaths(),
      title: 'Gölge AI Raporu',
      author: 'Scanfend Browser Guard',
      footer: (p, n) => `Sayfa ${p} / ${n}`,
      creationDate: AT,
    });
    const s = pdf.toString('latin1');
    expect(s.startsWith('%PDF-1.')).toBe(true);
    expect(s.trimEnd().endsWith('%%EOF')).toBe(true);
    expect((s.match(/\/Type \/Page\b/g) ?? []).length).toBeGreaterThanOrEqual(2);
    expect(s).toContain('DejaVuSans');
    expect(s).not.toMatch(/\/JavaScript|\/JS\b|\/OpenAction|\/URI/);
    if (process.env['SBG_WRITE_REPORT'] !== undefined) writeFileSync(process.env['SBG_WRITE_REPORT'], pdf);
  });
});
