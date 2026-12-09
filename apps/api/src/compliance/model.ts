// KVKK compliance evidence pack (ADR-0012): raw counts -> report model. Counts and policy
// state only; the one personal datum is the e-mail of the admin who changed the policy
// (owner decision, the pack is for the data controller itself).
import { DATA_TYPES, DEFAULT_POLICY, Policy, type DataType, type DeviceHealth, type PolicySection } from '@sbg/contracts';
import type { ReportRange } from '../report/model.js';

export interface PolicyChange {
  version: number;
  ts: Date;
  /** E-mail of the admin who saved it; null if unknown or removed. */
  actor: string | null;
  changes: PolicySection[];
}

export interface ComplianceRaw {
  tenantName: string;
  /**
   * Policy body in force at the end of the period (policy_history). Only when no history exists
   * for that time (saves made before migration 0013): the current stored policy.
   */
  policy: unknown;
  /** True only in that fallback, when the policy was changed after the period ended (the pack then shows a later state). */
  policyChangedAfter: boolean;
  /** Current device health summary. */
  devices: Record<DeviceHealth, number>;
  /** Devices that sent at least one event in the period. */
  reportingDevices: number;
  /** Policy changes in the period, oldest first. */
  policyChanges: PolicyChange[];
  /** audit_log_verify(): first broken chain sequence, null when the chain verifies. */
  chainBrokenAt: number | null;
  /** Event counts in the period; `messaging` = a dlp event from a messaging app (no aiTool). */
  events: { type: string; action: string; messaging: boolean; count: number }[];
  /** DLP findings in the period by data type and event action. */
  dlp: { type: DataType; action: string; count: number }[];
}

export const MEASURES = ['dlp_ai', 'dlp_messaging', 'masking', 'phishing', 'clickfix', 'password', 'bec', 'inventory', 'audit'] as const;
export type MeasureKey = (typeof MEASURES)[number];

/** KVKK technical-measure area each product measure supports. */
export const MEASURE_AREA: Record<MeasureKey, 'dlp' | 'masking' | 'malware' | 'access' | 'cyber' | 'inventory' | 'logs'> = {
  dlp_ai: 'dlp',
  dlp_messaging: 'dlp',
  masking: 'masking',
  phishing: 'malware',
  clickfix: 'malware',
  password: 'access',
  bec: 'cyber',
  inventory: 'inventory',
  audit: 'logs',
};

export interface Measure {
  key: MeasureKey;
  on: boolean;
  /** Events (or policy changes, for the audit log) in the period; null when not applicable. */
  evidence: number | null;
}

export const DLP_ACTIONS = ['block', 'mask', 'warn', 'warn_override', 'monitor'] as const;
export type DlpActionKey = (typeof DLP_ACTIONS)[number];

export interface ComplianceModel {
  tenantName: string;
  range: ReportRange;
  generatedAt: Date;
  policy: Policy;
  measures: Measure[];
  policyChanges: PolicyChange[];
  policyChangedAfter: boolean;
  chainBrokenAt: number | null;
  devices: Record<DeviceHealth, number>;
  reportingDevices: number;
  dlpMatrix: { type: DataType; counts: Record<DlpActionKey, number>; total: number }[];
  /** Non-DLP event totals in the period. */
  totals: { phishing: number; clickfix: number; password: number; bec: number; dlp: number };
}

export const DEFAULT_COMPLIANCE_DAYS = 30;

export function buildCompliance(raw: ComplianceRaw, range: ReportRange, generatedAt: Date): ComplianceModel {
  const parsed = Policy.safeParse(raw.policy);
  const policy = parsed.success ? parsed.data : DEFAULT_POLICY;
  const count = (pred: (e: ComplianceRaw['events'][number]) => boolean) => raw.events.filter(pred).reduce((n, e) => n + e.count, 0);
  const dlpOn = policy.dlp.enabled;
  const measures: Measure[] = [
    { key: 'dlp_ai', on: dlpOn, evidence: count((e) => e.type === 'dlp' && !e.messaging) },
    { key: 'dlp_messaging', on: dlpOn && policy.dlp.messaging !== false, evidence: count((e) => e.type === 'dlp' && e.messaging) },
    { key: 'masking', on: dlpOn && Object.values(policy.dlp.actions).includes('mask'), evidence: count((e) => e.type === 'dlp' && e.action === 'mask') },
    { key: 'phishing', on: policy.phishing.enabled, evidence: count((e) => e.type === 'phishing_warn' || e.type === 'phishing_block') },
    { key: 'clickfix', on: policy.clickfix.enabled, evidence: count((e) => e.type === 'clickfix') },
    { key: 'password', on: policy.password.enabled, evidence: count((e) => e.type === 'password_reuse') },
    { key: 'bec', on: policy.bec?.enabled !== false, evidence: count((e) => e.type === 'bec_warn') },
    { key: 'inventory', on: true, evidence: null },
    { key: 'audit', on: raw.chainBrokenAt === null, evidence: raw.policyChanges.length },
  ];

  const dlpMatrix = DATA_TYPES.map((type) => {
    const counts = Object.fromEntries(DLP_ACTIONS.map((a) => [a, 0])) as Record<DlpActionKey, number>;
    for (const r of raw.dlp) {
      if (r.type === type && (DLP_ACTIONS as readonly string[]).includes(r.action)) counts[r.action as DlpActionKey] += r.count;
    }
    return { type, counts, total: DLP_ACTIONS.reduce((n, a) => n + counts[a], 0) };
  });

  return {
    tenantName: raw.tenantName,
    range,
    generatedAt,
    policy,
    measures,
    policyChanges: raw.policyChanges,
    policyChangedAfter: raw.policyChangedAfter,
    chainBrokenAt: raw.chainBrokenAt,
    devices: raw.devices,
    reportingDevices: raw.reportingDevices,
    dlpMatrix,
    totals: {
      dlp: count((e) => e.type === 'dlp'),
      phishing: count((e) => e.type === 'phishing_warn' || e.type === 'phishing_block'),
      clickfix: count((e) => e.type === 'clickfix'),
      password: count((e) => e.type === 'password_reuse'),
      bec: count((e) => e.type === 'bec_warn'),
    },
  };
}
