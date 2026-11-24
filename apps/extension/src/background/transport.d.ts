import { Blocklist, EnrollRequest, EnrollResponse, EventBatch, Policy } from '@sbg/contracts';
import type { DeviceCreds } from '../shared/storage.js';
export declare class TransportError extends Error {
    readonly code: string;
    readonly status?: number | undefined;
    constructor(code: string, status?: number | undefined);
}
/** `Authorization: Device <deviceId>.<b64url(HMAC-SHA256(secret, METHOD|PATH|TS|SHA256(body)))>` */
export declare function signRequest(creds: Pick<DeviceCreds, 'deviceId' | 'deviceSecret'>, method: string, path: string, body: string, now?: number): Promise<Record<string, string>>;
export declare function enroll(apiBaseUrl: string, req: EnrollRequest): Promise<EnrollResponse>;
export type PolicyFetch = {
    status: 'not_modified';
} | {
    status: 'ok';
    etag: string;
    policy: Policy;
};
export declare function fetchPolicy(creds: DeviceCreds, etag?: string): Promise<PolicyFetch>;
export declare function postEvents(creds: DeviceCreds, batch: EventBatch): Promise<void>;
export declare function fetchBlocklist(creds: DeviceCreds): Promise<Blocklist>;
