// Report model -> layout-independent blocks (headings, paragraphs, tables) in TR or EN.
// Kept separate from the PDF renderer so the content can be tested as plain strings.
import { DATA_TYPES, configuredAction, type Action, type DataType } from '@sbg/contracts';
import en from '../../locales/en.json';
import tr from '../../locales/tr.json';
import { topPermissions } from '../lib/extension-risk.js';
import { HIGH_RISK, type ReportModel } from './model.js';

export type ReportLang = 'tr' | 'en';
type Key = keyof typeof tr;
const CATALOGS: Record<ReportLang, Record<Key, string>> = { tr, en };

export function rt(lang: ReportLang, key: Key, ...subs: (string | number)[]): string {
  return CATALOGS[lang][key].replace(/\{(\d)\}/g, (_m, i: string) => String(subs[Number(i)] ?? ''));
}

export interface Column {
  header: string;
  /** Relative width; columns share the page width proportionally. */
  width: number;
  align?: 'left' | 'right';
}

export type Block =
  | { kind: 'pagebreak' }
  | { kind: 'title'; text: string }
  | { kind: 'subtitle'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'subheading'; text: string }
  | { kind: 'paragraph'; text: string; muted?: boolean }
  | { kind: 'facts'; rows: [string, string][] }
  | { kind: 'table'; columns: Column[]; rows: string[][]; empty: string }
  | { kind: 'bullets'; items: string[] };

export function reportBlocks(m: ReportModel, lang: ReportLang): Block[] {
  const t = (key: Key, ...s: (string | number)[]) => rt(lang, key, ...s);
  const nf = new Intl.NumberFormat(lang === 'tr' ? 'tr-TR' : 'en-GB');
  const n = (v: number) => nf.format(v);
  const day = (d: string) =>
    new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
  const when = new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Europe/Istanbul',
  }).format(m.generatedAt);
  const dataLabel = (d: DataType) => t(`data_${d}`);
  const actionLabel = (a: string) => (Object.hasOwn(tr, `action_${a}`) ? t(`action_${a}` as Key) : a);
  const onOff = (v: boolean) => t(v ? 'report_on' : 'report_off');

  const blocks: Block[] = [
    // 1. Cover
    { kind: 'subtitle', text: t('report_brand') },
    { kind: 'title', text: t('report_title') },
    { kind: 'subtitle', text: m.tenantName },
    {
      kind: 'facts',
      rows: [
        [t('report_cover_period'), t('report_range', day(m.range.from), day(m.range.to))],
        [t('report_cover_devices'), n(m.devices)],
        [t('report_cover_users'), n(m.users)],
        [t('report_cover_mode'), t(`report_mode_${m.mode}`)],
      ],
    },
    { kind: 'subheading', text: t('report_summary') },
    {
      kind: 'facts',
      rows: [
        [t('report_summary_tools'), t('report_summary_tools_value', n(m.aiTools.length), n(m.aiTools.filter((x) => !x.approved).length))],
        [t('report_summary_sensitive'), n(DATA_TYPES.reduce((s, d) => s + m.dlpTotals[d], 0))],
        [t('report_summary_extensions'), n(m.extensions.filter((e) => e.risk >= HIGH_RISK).length)],
        [t('report_summary_attacks'), `${n(m.clickfix.total)} / ${n(m.passwordReuse.total)}`],
      ],
    },
    { kind: 'paragraph', text: t('report_generated', when), muted: true },
    { kind: 'paragraph', text: t('report_privacy_note'), muted: true },
  ];
  if (m.mode === 'monitor_only') blocks.push({ kind: 'paragraph', text: t('report_monitor_note'), muted: true });
  blocks.push({ kind: 'pagebreak' });

  // 2. AI tools
  blocks.push(
    { kind: 'heading', text: t('report_s2') },
    { kind: 'paragraph', text: t('report_s2_intro'), muted: true },
    {
      kind: 'table',
      columns: [
        { header: t('report_col_tool'), width: 3 },
        { header: t('report_col_users'), width: 1.2, align: 'right' },
        { header: t('report_col_visits'), width: 1.4, align: 'right' },
        { header: t('report_col_status'), width: 1.6 },
      ],
      rows: m.aiTools.map((r) => [r.name, n(r.users), n(r.visits), t(r.approved ? 'report_tool_approved' : 'report_tool_unapproved')]),
      empty: t('report_empty'),
    },
  );

  // 3. Sensitive data: data type x tool (counts only)
  const used = DATA_TYPES.filter((d) => m.dlpTotals[d] > 0);
  const types = used.length > 0 ? used : DATA_TYPES.slice(0, 4);
  blocks.push(
    { kind: 'heading', text: t('report_s3') },
    { kind: 'paragraph', text: t('report_s3_intro'), muted: true },
    {
      kind: 'table',
      columns: [
        { header: t('report_col_tool'), width: 2.4 },
        ...types.map((d) => ({ header: dataLabel(d), width: 1, align: 'right' as const })),
        { header: t('report_col_total'), width: 1, align: 'right' },
      ],
      rows: m.dlpByTool.map((r) => [r.messaging ? t('report_messaging_name', r.name) : r.name, ...types.map((d) => n(r.counts[d])), n(r.total)]),
      empty: t('report_empty'),
    },
  );
  if (m.dlpActions.length > 0) {
    const parts = m.dlpActions.map((a) => `${actionLabel(a.key)} ${n(a.count)}`).join(', ');
    blocks.push({ kind: 'paragraph', text: t('report_s3_actions', parts), muted: true });
  }

  // 4. Risky extensions
  blocks.push(
    { kind: 'heading', text: t('report_s4') },
    { kind: 'paragraph', text: t('report_s4_intro'), muted: true },
    {
      kind: 'table',
      columns: [
        { header: t('report_col_extension'), width: 3 },
        { header: t('report_col_risk'), width: 0.8, align: 'right' },
        { header: t('report_col_devices'), width: 0.8, align: 'right' },
        { header: t('report_col_permissions'), width: 3 },
      ],
      rows: m.extensions.map((e) => [e.name, n(e.risk), n(e.devices), topPermissions(e.permissions, 3).join(', ')]),
      empty: t('report_empty'),
    },
  );

  // 5. ClickFix and password reuse
  const domainTable = (rows: { key: string; count: number }[]): Block => ({
    kind: 'table',
    columns: [
      { header: t('report_col_domain'), width: 4 },
      { header: t('report_col_events'), width: 1, align: 'right' },
    ],
    rows: rows.map((r) => [r.key, n(r.count)]),
    empty: t('report_empty'),
  });
  blocks.push(
    { kind: 'heading', text: t('report_s5') },
    { kind: 'subheading', text: t('report_s5_clickfix', n(m.clickfix.total)) },
    domainTable(m.clickfix.domains),
    { kind: 'subheading', text: t('report_s5_password', n(m.passwordReuse.total)) },
    domainTable(m.passwordReuse.domains),
  );

  // 6. Recommendations and suggested policy
  const cur = m.currentPolicy;
  const sug = m.suggestedPolicy;
  const policyRows: string[][] = [
    [t('report_setting_mode'), t(`report_mode_${cur.mode}`), t(`report_mode_${sug.mode}`)],
    ...DATA_TYPES.map((d) => [
      `DLP: ${dataLabel(d)}`,
      actionLabel(configuredAction(cur, d)),
      actionLabel(configuredAction(sug, d) satisfies Action),
    ]),
    [t('report_setting_password'), onOff(cur.password.enabled), onOff(sug.password.enabled)],
    [t('report_setting_phishing'), onOff(cur.phishing.enabled), onOff(sug.phishing.enabled)],
    [
      t('report_setting_clickfix'),
      cur.clickfix.enabled ? actionLabel(cur.clickfix.action) : t('report_off'),
      sug.clickfix.enabled ? actionLabel(sug.clickfix.action) : t('report_off'),
    ],
  ];
  blocks.push(
    { kind: 'heading', text: t('report_s6') },
    { kind: 'bullets', items: m.recommendations.map((r) => t(r.key, ...r.params)) },
    { kind: 'subheading', text: t('report_suggested_policy') },
    {
      kind: 'table',
      columns: [
        { header: t('report_col_setting'), width: 3 },
        { header: t('report_col_current'), width: 2 },
        { header: t('report_col_suggested'), width: 2 },
      ],
      rows: policyRows,
      empty: '',
    },
  );
  return blocks;
}

/** All visible text of the blocks (tests and the content-safety check). */
export function blocksText(blocks: readonly Block[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    if (b.kind === 'facts') out.push(...b.rows.flat());
    else if (b.kind === 'table') out.push(...b.columns.map((c) => c.header), ...b.rows.flat(), b.empty);
    else if (b.kind === 'bullets') out.push(...b.items);
    else if (b.kind !== 'pagebreak') out.push(b.text);
  }
  return out.join('\n');
}
