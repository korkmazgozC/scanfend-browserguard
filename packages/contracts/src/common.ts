import { z } from 'zod';

export const DataType = z.enum(['tckn', 'vkn', 'iban', 'card', 'email_bulk', 'phone_bulk', 'secret']);
export type DataType = z.infer<typeof DataType>;
export const DATA_TYPES = DataType.options;

/** Embedded phishing / ClickFix drill scenarios (ADR-0013). */
export const DrillScenario = z.enum(['login', 'clickfix']);
export type DrillScenario = z.infer<typeof DrillScenario>;
export const DrillOutcome = z.enum(['shown', 'failed', 'closed']);
export type DrillOutcome = z.infer<typeof DrillOutcome>;
