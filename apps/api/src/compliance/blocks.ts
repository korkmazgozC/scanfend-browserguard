// KVKK evidence pack model -> layout-independent blocks in TR or EN (ADR-0012). Rendered by the
// same PDF renderer as the Shadow AI report.
import type { DataType } from '@sbg/contracts';
import { rt, type Block, type ReportLang } from '../report/blocks.js';
import { DLP_ACTIONS, MEASURE_AREA, type ComplianceModel } from './model.js';

export function complianceBlocks(m: ComplianceModel, lang: ReportLang): Block[] {
  const t = (key: Parameters<typeof rt>[1], ...s: (string | number)[]) => rt(lang, key, ...s);
  const locale = lang === 'tr' ? 'tr-TR' : 'en-GB';
  const nf = new Intl.NumberFormat(locale);
  const n = (v: number) => nf.format(v);
  const day = (d: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${d}T00:00:00Z`));
  const when = (d: Date) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Istanbul' }).format(d);
  const dataLabel = (d: DataType) => t(`data_${d}`);
  const onOff = (v: boolean) => t(v ? 'report_on' : 'report_off');
  const chain =
    m.chainBrokenAt === null ? t('kvkk_chain_ok') : t('kvkk_chain_broken', n(m.chainBrokenAt));

  const blocks: Block[] = [
    // Cover
    { kind: 'subtitle', text: t('report_brand') },
    { kind: 'title', text: t('kvkk_title') },
    { kind: 'subtitle', text: m.tenantName },
    {
      kind: 'facts',
      rows: [
        [t('report_cover_period'), t('report_range', day(m.range.from), day(m.range.to))],
        [t('report_cover_mode'), t(`report_mode_${m.policy.mode}`)],
        [t('kvkk_policy_version'), n(m.policy.version)],
        [t('kvkk_audit_chain'), chain],
      ],
    },
    { kind: 'paragraph', text: t('report_generated', when(m.generatedAt)), muted: true },
    { kind: 'paragraph', text: t('kvkk_purpose') },
    { kind: 'paragraph', text: t('kvkk_disclaimer'), muted: true },
  ];
  if (m.policyChangedAfter) blocks.push({ kind: 'paragraph', text: t('kvkk_policy_later_note') });
  if (m.policy.mode === 'monitor_only') blocks.push({ kind: 'paragraph', text: t('kvkk_monitor_note') });
  blocks.push({ kind: 'pagebreak' });

  // 1. Technical measures
  const actions = m.policy.dlp.actions;
  blocks.push(
    { kind: 'heading', text: t('kvkk_s1') },
    { kind: 'paragraph', text: t('kvkk_s1_intro'), muted: true },
    {
      kind: 'table',
      columns: [
        { header: t('kvkk_col_measure'), width: 3 },
        { header: t('kvkk_col_area'), width: 3 },
        { header: t('report_col_status'), width: 1.2 },
        { header: t('kvkk_col_evidence'), width: 1.4, align: 'right' },
      ],
      rows: m.measures.map((x) => [
        t(`kvkk_measure_${x.key}`),
        t(`kvkk_area_${MEASURE_AREA[x.key]}`),
        x.key === 'audit' ? t(x.on ? 'kvkk_verified' : 'kvkk_broken') : onOff(x.on),
        x.evidence === null ? '—' : n(x.evidence),
      ]),
      empty: t('report_empty'),
    },
    { kind: 'subheading', text: t('kvkk_dlp_actions') },
    {
      kind: 'facts',
      rows: [
        ...(Object.keys(actions) as DataType[]).map((d): [string, string] => [dataLabel(d), t(`action_${actions[d] ?? 'monitor'}`)]),
        [t('kvkk_oversize'), t(`action_${m.policy.dlp.oversize ?? 'block'}`)],
        [t('report_setting_clickfix'), m.policy.clickfix.enabled ? t(`action_${m.policy.clickfix.action}`) : onOff(false)],
      ],
    },
    { kind: 'pagebreak' },
  );

  // 2. Policy history + audit log
  blocks.push(
    { kind: 'heading', text: t('kvkk_s2') },
    { kind: 'paragraph', text: t('kvkk_s2_intro'), muted: true },
    { kind: 'paragraph', text: chain },
    {
      kind: 'table',
      columns: [
        { header: t('kvkk_col_version'), width: 1 },
        { header: t('kvkk_col_date'), width: 2.2 },
        { header: t('kvkk_col_changes'), width: 3 },
        { header: t('kvkk_col_actor'), width: 3 },
      ],
      rows: m.policyChanges.map((c) => [
        n(c.version),
        when(c.ts),
        c.changes.length > 0 ? c.changes.map((s) => t(`kvkk_section_${s}`)).join(', ') : '—',
        c.actor ?? t('kvkk_actor_unknown'),
      ]),
      empty: t('kvkk_no_changes'),
    },
  );

  // 3. Event summary (counts only)
  blocks.push(
    { kind: 'heading', text: t('kvkk_s3') },
    { kind: 'paragraph', text: t('kvkk_s3_intro'), muted: true },
    {
      kind: 'table',
      columns: [
        { header: t('kvkk_col_data'), width: 2 },
        ...DLP_ACTIONS.map((a) => ({ header: t(`action_${a}`), width: 1.2, align: 'right' as const })),
        { header: t('report_col_total'), width: 1, align: 'right' },
      ],
      rows: m.dlpMatrix.filter((r) => r.total > 0).map((r) => [dataLabel(r.type), ...DLP_ACTIONS.map((a) => n(r.counts[a])), n(r.total)]),
      empty: t('report_empty'),
    },
    {
      kind: 'facts',
      rows: [
        [t('kvkk_total_dlp'), n(m.totals.dlp)],
        [t('kvkk_total_phishing'), n(m.totals.phishing)],
        [t('kvkk_total_clickfix'), n(m.totals.clickfix)],
        [t('kvkk_total_password'), n(m.totals.password)],
        [t('kvkk_total_bec'), n(m.totals.bec)],
      ],
    },
  );

  // 4. Coverage + data minimisation
  blocks.push(
    { kind: 'heading', text: t('kvkk_s4') },
    {
      kind: 'facts',
      rows: [
        [t('kvkk_devices_active'), n(m.devices.active)],
        [t('kvkk_devices_quiet'), n(m.devices.quiet)],
        [t('kvkk_devices_stale'), n(m.devices.stale)],
        [t('kvkk_devices_revoked'), n(m.devices.revoked)],
        [t('kvkk_devices_reporting'), n(m.reportingDevices)],
      ],
    },
    { kind: 'subheading', text: t('kvkk_minimisation') },
    {
      kind: 'bullets',
      items: [t('kvkk_min_content'), t('kvkk_min_fields'), t('kvkk_min_hash'), t('kvkk_min_retention'), t('kvkk_min_access')],
    },
  );
  return blocks;
}
