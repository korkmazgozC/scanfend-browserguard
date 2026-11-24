import type { ConsoleSession } from './db/console-store.js';
import type { DeviceAuthRecord } from './db/store.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Exact request body bytes as received (null for body-less requests); signed by devices. */
    rawBody: Buffer | null;
    /** Set by the device-auth preHandler; tenant id is taken ONLY from here. */
    device: DeviceAuthRecord | null;
    /** Set by the console session preHandler; tenant id and role are taken ONLY from here. */
    admin: ConsoleSession | null;
  }
}

export {};
