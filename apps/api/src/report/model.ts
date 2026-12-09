// Shadow AI report (PRD "Gölge AI Raporu", S4-03): raw aggregates -> report model with
// recommendations and a suggested Browser Guard policy. Pure: no I/O, no clock.
// The report only ever contains counts, catalog tool keys, eTLD+1 domains and extension
// metadata; no e-mail addresses, no content (CLAUDE.md rule 1).
import { AI_CATALOG, MESSAGING_CATALOG } from '@sbg/ai-catalog';
import { DATA_TYPES, DEFAULT_POLICY, EXTENSION_RISK_HIGH, Policy, type Action, type DataType } from '@sbg/contracts';

/** Inclusive calendar days in Europe/Istanbul, YYYY-MM-DD. */
export interface ReportRange {
  from: string;
  to: string;
}

export interface CountRow {
  key: string;
  count: number;
}

export interface ReportRaw {
  tenantName: string;
  /** Stored policy body (validated here), null if the tenant never saved one. */
  policy: unknown;
  /** Devices / distinct known users that sent any event in the range. */
  devices: number;
  users: number;
  aiUsage: { tool: string; users: number; visits: number }[];
  /** Sum of detected values per (tool, data type) in dlp events. */
  dlp: { tool: string; type: DataType; count: number }[];
  /** dlp events per action (monitor, warn, warn_override, mask, block). */
  dlpActions: CountRow[];
  /** Highest-risk extensions in the current inventory (risk desc), at most 10. */
  extensions: { extId: string; name: string; risk: number; devices: number; permissions: string[] }[];
  /** Events per domain, most first (at most 5), and the total. */
  clickfix: { total: number; domains: CountRow[] };
  passwordReuse: { total: number; domains: CountRow[] };
}

export type RecommendationKey =
  | 'rec_enforce'
  | 'rec_card_block'
  | 'rec_identity_mask'
  | 'rec_approve_tool'
  | 'rec_unapproved_tools'
  | 'rec_password'
  | 'rec_clickfix'
  | 'rec_extensions'
  | 'rec_no_findings';

export interface Recommendation {
  key: RecommendationKey;
  params: (string | number)[];
}

export interface AiToolRow {
  tool: string;
  name: string;
  users: number;
  visits: number;
  approved: boolean;
}

export interface ReportModel {
  tenantName: string;
  range: ReportRange;
  generatedAt: Date;
  mode: Policy['mode'];
  devices: number;
  users: number;
  aiTools: AiToolRow[];
  /** Tools that saw sensitive data, with counts per data type, most first. */
  /** `messaging`: a web messaging app (ADR-0011), keyed by its domain, not an AI tool. */
  dlpByTool: { tool: string; name: string; messaging: boolean; counts: Record<DataType, number>; total: number }[];
  dlpTotals: Record<DataType, number>;
  dlpActions: CountRow[];
  extensions: ReportRaw['extensions'];
  clickfix: ReportRaw['clickfix'];
  passwordReuse: ReportRaw['passwordReuse'];
  recommendations: Recommendation[];
  /** The suggested policy and which top-level sections differ from the current one. */
  suggestedPolicy: Policy;
  currentPolicy: Policy;
}

/** Extensions at or above this score are called out for review. */
export const HIGH_RISK = EXTENSION_RISK_HIGH;

const messagingApp = (key: string) => MESSAGING_CATALOG.find((t) => t.domains.includes(key));
const toolName = (key: string): string => AI_CATALOG.find((t) => t.key === key)?.name ?? messagingApp(key)?.name ?? key;
const zero = (): Record<DataType, number> => ({ tckn: 0, vkn: 0, iban: 0, card: 0, email_bulk: 0, phone_bulk: 0, secret: 0 });

/** Strictest of two actions. */
const RANK: Record<Action, number> = { monitor: 0, warn: 1, mask: 2, block: 3 };
const atLeast = (cur: Action | undefined, min: Action): Action => (cur !== undefined && RANK[cur] >= RANK[min] ? cur : min);

/** Minimum action suggested for a data type that was seen during the trial. */
const SUGGESTED_MIN: Record<DataType, Action> = {
  card: 'block',
  tckn: 'mask',
  iban: 'mask',
  vkn: 'warn',
  email_bulk: 'warn',
  phone_bulk: 'warn',
  secret: 'block',
};

export function buildReport(raw: ReportRaw, range: ReportRange, generatedAt: Date): ReportModel {
  const parsed = Policy.safeParse(raw.policy);
  const current = parsed.success ? parsed.data : DEFAULT_POLICY;
  const approved = new Set(current.dlp.allowedAiTools);

  const aiTools = [...raw.aiUsage]
    .sort((a, b) => b.visits - a.visits || b.users - a.users || a.tool.localeCompare(b.tool))
    .map((u) => ({ tool: u.tool, name: toolName(u.tool), users: u.users, visits: u.visits, approved: approved.has(u.tool) }));

  const byTool = new Map<string, Record<DataType, number>>();
  const dlpTotals = zero();
  for (const r of raw.dlp) {
    const counts = byTool.get(r.tool) ?? zero();
    counts[r.type] += r.count;
    dlpTotals[r.type] += r.count;
    byTool.set(r.tool, counts);
  }
  const sum = (c: Record<DataType, number>) => DATA_TYPES.reduce((n, t) => n + c[t], 0);
  const dlpByTool = [...byTool.entries()]
    .map(([tool, counts]) => ({ tool, name: toolName(tool), messaging: messagingApp(tool) !== undefined, counts, total: sum(counts) }))
    .filter((r) => r.total > 0)
    .sort((a, b) => b.total - a.total || a.tool.localeCompare(b.tool));

  // Suggested policy: enforce, stricter actions for data types seen, ClickFix/password on.
  const actions = { ...current.dlp.actions };
  for (const t of DATA_TYPES) if (dlpTotals[t] > 0) actions[t] = atLeast(actions[t], SUGGESTED_MIN[t]);
  const suggested: Policy = {
    ...current,
    mode: 'enforce',
    dlp: { ...current.dlp, enabled: true, actions },
    password: { ...current.password, enabled: true },
    phishing: { ...current.phishing, enabled: true },
    clickfix: { enabled: true, action: 'block' },
  };

  const recs: Recommendation[] = [];
  if (current.mode === 'monitor_only') recs.push({ key: 'rec_enforce', params: [] });
  if (dlpTotals.card > 0) recs.push({ key: 'rec_card_block', params: [dlpTotals.card] });
  const identity = dlpTotals.tckn + dlpTotals.iban;
  if (identity > 0) recs.push({ key: 'rec_identity_mask', params: [identity] });
  const unapproved = aiTools.filter((t) => !t.approved);
  const top = unapproved[0];
  if (top !== undefined && current.dlp.allowedAiTools.length === 0) recs.push({ key: 'rec_approve_tool', params: [top.name, top.users] });
  if (unapproved.length > 1) recs.push({ key: 'rec_unapproved_tools', params: [unapproved.length] });
  if (raw.passwordReuse.total > 0) recs.push({ key: 'rec_password', params: [raw.passwordReuse.total] });
  if (raw.clickfix.total > 0) recs.push({ key: 'rec_clickfix', params: [raw.clickfix.total] });
  const risky = raw.extensions.filter((e) => e.risk >= HIGH_RISK);
  if (risky.length > 0) recs.push({ key: 'rec_extensions', params: [risky.length, HIGH_RISK] });
  if (recs.length === 0) recs.push({ key: 'rec_no_findings', params: [] });

  return {
    tenantName: raw.tenantName,
    range,
    generatedAt,
    mode: current.mode,
    devices: raw.devices,
    users: raw.users,
    aiTools,
    dlpByTool,
    dlpTotals,
    dlpActions: raw.dlpActions,
    extensions: raw.extensions.slice(0, 10),
    clickfix: raw.clickfix,
    passwordReuse: raw.passwordReuse,
    recommendations: recs,
    suggestedPolicy: suggested,
    currentPolicy: current,
  };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_REPORT_DAYS = 90;
export const DEFAULT_REPORT_DAYS = 14;

/** Istanbul calendar day (YYYY-MM-DD) of an instant. */
export function istanbulDay(at: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul', year: 'numeric', month: '2-digit', day: '2-digit' }).format(at);
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const daysBetween = (a: string, b: string): number => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/**
 * Validates a requested range against "today" (Istanbul). Defaults to the last 14 days
 * including today; at most 90 days (event retention); no future days.
 */
export function resolveRange(q: { from?: string | undefined; to?: string | undefined }, now: number, defaultDays = DEFAULT_REPORT_DAYS): ReportRange | null {
  const today = istanbulDay(now);
  const to = q.to ?? today;
  const from = q.from ?? addDays(to, -(defaultDays - 1));
  if (!DAY.test(from) || !DAY.test(to) || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return null;
  if (addDays(from, 0) !== from || addDays(to, 0) !== to) return null; // e.g. 2026-02-31
  if (to > today || from > to || daysBetween(from, to) + 1 > MAX_REPORT_DAYS) return null;
  // Events older than the retention period are gone; a report on them would show empty tables.
  if (from < addDays(today, -MAX_REPORT_DAYS)) return null;
  return { from, to };
}
