// The console's only network module. Every response is parsed with the shared Zod contract;
// anything that does not match is treated as an error and never rendered.
import {
  ApiError,
  ConsoleAdmin,
  ConsoleAdminsResponse,
  ConsoleAuditResponse,
  ConsoleEnrollmentTokenCreated,
  ConsoleEnrollmentTokensResponse,
  ConsoleDevicesResponse,
  ConsoleDrillsResponse,
  ConsoleExtensionsResponse,
  ConsoleEventsResponse,
  ConsoleMe,
  ConsoleMfaConfirmed,
  ConsoleMfaSetup,
  ConsoleMfaStatus,
  ConsoleMsspOverview,
  ConsolePlan,
  ConsolePolicyHistory,
  ConsolePolicyResponse,
  ConsolePolicySaved,
  ConsoleProviders,
  ConsoleSiemSecret,
  ConsoleSiemSettings,
  ConsoleSiemTestResult,
  ConsoleTenants,
  type ConsoleAdminInvite,
  type ConsoleRole,
  type ConsoleSiemUpdate,
  type DeviceHealth,
  type DevicesCursor,
  type EventType,
  type MfaVerifyInput,
  type Policy,
} from '@sbg/contracts';
import type { z } from 'zod';

export class ApiFailure extends Error {
  /** status 0 = the response did not match the contract; code = the API's stable error code, if any. */
  constructor(
    readonly status: number,
    readonly code: string | null = null,
  ) {
    super(`api ${status}`);
    this.name = 'ApiFailure';
  }
}

/** Failure with the API's error code ({ error, requestId }) when the body carries one. */
async function failure(res: Response): Promise<ApiFailure> {
  try {
    const body = ApiError.safeParse(await res.json());
    return new ApiFailure(res.status, body.success ? body.data.error : null);
  } catch {
    return new ApiFailure(res.status);
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export function createApi(fetchImpl: FetchLike) {
  async function get<T extends z.ZodTypeAny>(path: string, schema: T): Promise<z.infer<T>> {
    const res = await fetchImpl(path, { credentials: 'same-origin', headers: { accept: 'application/json' }, redirect: 'error' });
    if (!res.ok) throw await failure(res);
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success) throw new ApiFailure(0);
    return parsed.data;
  }

  /** POST with a JSON body; null schema = no response body expected. */
  async function post<T extends z.ZodTypeAny>(path: string, body: unknown, schema: T | null): Promise<z.infer<T> | undefined> {
    const res = await fetchImpl(path, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { accept: 'application/json', 'content-type': 'application/json' },
      body: JSON.stringify(body ?? {}),
      redirect: 'error',
    });
    if (!res.ok) throw await failure(res);
    if (schema === null) return undefined;
    const parsed = schema.safeParse(await res.json());
    if (!parsed.success) throw new ApiFailure(0);
    return parsed.data;
  }

  return {
    mfaStatus: () => get('/api/v1/console/mfa', ConsoleMfaStatus),
    mfaSetup: async () => (await post('/api/v1/console/mfa/setup', {}, ConsoleMfaSetup)) as ConsoleMfaSetup,
    mfaConfirm: async (code: string) => (await post('/api/v1/console/mfa/confirm', { code }, ConsoleMfaConfirmed)) as ConsoleMfaConfirmed,
    mfaVerify: async (input: MfaVerifyInput) => {
      await post('/api/v1/console/mfa/verify', input, null);
    },
    mfaReset: async () => {
      await post('/api/v1/console/mfa/reset', {}, null);
    },
    providers: () => get('/api/v1/console/auth/providers', ConsoleProviders),
    me: () => get('/api/v1/console/me', ConsoleMe),
    /** ADR-0023: memberships of the signed-in identity (one per tenant). */
    tenants: () => get('/api/v1/console/session/tenants', ConsoleTenants),
    /** ADR-0023: replaces the session cookie by a session of that membership (by admin id). */
    switchTenant: async (adminId: string) => {
      await post('/api/v1/console/session/switch', { adminId }, null);
    },
    msspOverview: () => get('/api/v1/console/mssp/overview', ConsoleMsspOverview),
    events: (opts: { type?: EventType; cursor?: { beforeTs: string; beforeId: string }; limit?: number }) => {
      const q = new URLSearchParams({ limit: String(opts.limit ?? 50) });
      if (opts.type !== undefined) q.set('type', opts.type);
      if (opts.cursor !== undefined) {
        q.set('beforeTs', opts.cursor.beforeTs);
        q.set('beforeId', opts.cursor.beforeId);
      }
      return get(`/api/v1/console/events?${q.toString()}`, ConsoleEventsResponse);
    },
    extensions: () => get('/api/v1/console/extensions', ConsoleExtensionsResponse),
    drills: () => get('/api/v1/console/drills', ConsoleDrillsResponse),
    audit: (beforeSeq?: number) =>
      get(`/api/v1/console/audit?limit=50${beforeSeq === undefined ? '' : `&beforeSeq=${String(beforeSeq)}`}`, ConsoleAuditResponse),
    /** One page (the server's default size); pass the previous page's `next` as cursor for the following one. */
    devices: (opts: { health?: DeviceHealth; cursor?: DevicesCursor } = {}) => {
      const q = new URLSearchParams();
      if (opts.health !== undefined) q.set('health', opts.health);
      if (opts.cursor !== undefined) {
        q.set('afterRevoked', String(opts.cursor.afterRevoked));
        q.set('afterTs', opts.cursor.afterTs);
        q.set('afterId', opts.cursor.afterId);
      }
      const query = q.toString();
      return get(`/api/v1/console/devices${query === '' ? '' : `?${query}`}`, ConsoleDevicesResponse);
    },
    plan: () => get('/api/v1/console/plan', ConsolePlan),
    revokeDevice: async (deviceId: string) => {
      await post(`/api/v1/console/devices/${encodeURIComponent(deviceId)}/revoke`, {}, null);
    },
    policy: () => get('/api/v1/console/policy', ConsolePolicyResponse),
    policyHistory: () => get('/api/v1/console/policy/history', ConsolePolicyHistory),
    savePolicy: async (expectedVersion: number, policy: Policy) => {
      const res = await fetchImpl('/api/v1/console/policy', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify({ expectedVersion, policy }),
        redirect: 'error',
      });
      if (!res.ok) throw new ApiFailure(res.status);
      const parsed = ConsolePolicySaved.safeParse(await res.json());
      if (!parsed.success) throw new ApiFailure(0);
      return parsed.data;
    },
    siem: () => get('/api/v1/console/siem', ConsoleSiemSettings),
    saveSiem: async (input: ConsoleSiemUpdate) => {
      const res = await fetchImpl('/api/v1/console/siem', {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        body: JSON.stringify(input),
        redirect: 'error',
      });
      if (!res.ok) throw new ApiFailure(res.status);
      const parsed = ConsoleSiemSettings.safeParse(await res.json());
      if (!parsed.success) throw new ApiFailure(0);
      return parsed.data;
    },
    rotateSiemSecret: async () => (await post('/api/v1/console/siem/rotate-secret', {}, ConsoleSiemSecret)) as ConsoleSiemSecret,
    testSiem: async () => (await post('/api/v1/console/siem/test', {}, ConsoleSiemTestResult)) as ConsoleSiemTestResult,
    /** ADR-0024: admins of the tenant and the sign-in providers an invite can use. */
    admins: () => get('/api/v1/console/admins', ConsoleAdminsResponse),
    inviteAdmin: async (input: ConsoleAdminInvite) => (await post('/api/v1/console/admins', input, ConsoleAdmin)) as ConsoleAdmin,
    setAdminRole: async (adminId: string, role: ConsoleRole) => {
      await post(`/api/v1/console/admins/${encodeURIComponent(adminId)}/role`, { role }, null);
    },
    removeAdmin: async (adminId: string) => {
      await post(`/api/v1/console/admins/${encodeURIComponent(adminId)}/remove`, {}, null);
    },
    /** ADR-0024: enrollment tokens (never the token itself) and the deployment values. */
    enrollmentTokens: () => get('/api/v1/console/enrollment-tokens', ConsoleEnrollmentTokensResponse),
    /** The response is the only time the token is ever shown. */
    createEnrollmentToken: async (days: number) =>
      (await post('/api/v1/console/enrollment-tokens', { days }, ConsoleEnrollmentTokenCreated)) as ConsoleEnrollmentTokenCreated,
    revokeEnrollmentToken: async (tokenId: string) => {
      await post(`/api/v1/console/enrollment-tokens/${encodeURIComponent(tokenId)}/revoke`, {}, null);
    },
    logout: async () => {
      const res = await fetchImpl('/api/v1/console/auth/logout', { method: 'POST', credentials: 'same-origin', redirect: 'error' });
      if (!res.ok && res.status !== 401) throw new ApiFailure(res.status);
    },
  };
}

export type Api = ReturnType<typeof createApi>;

/** Login is a full-page navigation (the API redirects to the IdP). */
export function loginUrl(provider: string): string {
  return `/api/v1/console/auth/login?provider=${encodeURIComponent(provider)}`;
}
