// Console role-based access control (docs/PRD.md F8, docs/SECURITY.md §3 EoP).
// Every console route declares exactly one permission; there is no implicit access.
import { z } from 'zod';

export const Role = z.enum(['owner', 'admin', 'viewer']);
export type Role = z.infer<typeof Role>;

export const PERMISSIONS = {
  'events:read': ['owner', 'admin', 'viewer'],
  'devices:read': ['owner', 'admin', 'viewer'],
  'reports:read': ['owner', 'admin', 'viewer'],
  /** KVKK evidence pack (ADR-0012): names the admins who changed the policy. */
  'compliance:read': ['owner', 'admin'],
  'audit:read': ['owner', 'admin', 'viewer'],
  'policy:read': ['owner', 'admin', 'viewer'],
  'policy:write': ['owner', 'admin'],
  /** ADR-0014: revoking a device frees its seat. */
  'devices:write': ['owner', 'admin'],
  /** ADR-0021: SIEM export settings (targets and the webhook secret are sensitive: no viewer). */
  'siem:read': ['owner', 'admin'],
  'siem:write': ['owner', 'admin'],
  'admins:manage': ['owner'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

/** Permissions that change tenant state; they additionally require an MFA-backed session. */
export const MFA_REQUIRED: ReadonlySet<Permission> = new Set<Permission>(['policy:write', 'devices:write', 'siem:write', 'admins:manage']);

export function can(role: Role, permission: Permission): boolean {
  return (PERMISSIONS[permission] as readonly Role[]).includes(role);
}

export function permissionsOf(role: Role): Permission[] {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(role, p));
}
