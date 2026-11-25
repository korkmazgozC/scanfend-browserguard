import { z } from 'zod';

// Plans, device seat limit and trial (docs/adr/0014-planlar-ve-cihaz-siniri.md).
// One source for the API (enrollment check, console gate) and the console (plan band).

export const PlanName = z.enum(['trial', 'standard', 'enterprise']);
export type PlanName = z.infer<typeof PlanName>;

/** unlimited = tenant has no plan row (existing installs); grace = ended < PLAN_GRACE_MS ago. */
export const PlanState = z.enum(['unlimited', 'active', 'grace', 'expired']);
export type PlanState = z.infer<typeof PlanState>;

const DAY_MS = 24 * 60 * 60_000;

/** A device counts as a seat when not revoked and seen (or enrolled) within this window. */
export const SEAT_WINDOW_MS = 30 * DAY_MS;
/** Everything keeps working this long after the plan end; then the console turns read-only. */
export const PLAN_GRACE_MS = 14 * DAY_MS;
export const TRIAL_DAYS = 30;
export const TRIAL_SEATS = 25;
export const MAX_SEATS = 100_000;
/** The console warns from this share of the seat limit. */
export const SEAT_WARN_RATIO = 0.9;

/** Enrollments accepted up to the limit plus 10 % (at least 2 devices): user decision, ADR-0014. */
export function seatAllowance(seatLimit: number): number {
  return seatLimit + Math.max(2, Math.ceil(seatLimit * 0.1));
}

export function planState(plan: { endsAt: Date } | null, now: number): PlanState {
  if (plan === null) return 'unlimited';
  const end = plan.endsAt.getTime();
  if (now < end) return 'active';
  return now < end + PLAN_GRACE_MS ? 'grace' : 'expired';
}

export const ConsolePlan = z
  .object({
    state: PlanState,
    plan: PlanName.nullable(),
    seatLimit: z.number().int().min(1).max(MAX_SEATS).nullable(),
    /** Seat limit plus tolerance: enrollments beyond this are refused. */
    seatAllowance: z.number().int().min(1).nullable(),
    /** Devices counted as seats right now (see SEAT_WINDOW_MS). */
    activeSeats: z.number().int().min(0),
    startsAt: z.string().datetime().nullable(),
    endsAt: z.string().datetime().nullable(),
    graceEndsAt: z.string().datetime().nullable(),
  })
  .strict();
export type ConsolePlan = z.infer<typeof ConsolePlan>;
