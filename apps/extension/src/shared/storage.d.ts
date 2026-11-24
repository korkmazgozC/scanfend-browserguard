import { z } from 'zod';
export declare const DeviceCreds: z.ZodObject<{
    deviceId: z.ZodString;
    deviceSecret: z.ZodString;
    apiBaseUrl: z.ZodString;
    tenantId: z.ZodString;
}, "strict", z.ZodTypeAny, {
    deviceId: string;
    deviceSecret: string;
    apiBaseUrl: string;
    tenantId: string;
}, {
    deviceId: string;
    deviceSecret: string;
    apiBaseUrl: string;
    tenantId: string;
}>;
export type DeviceCreds = z.infer<typeof DeviceCreds>;
export declare const StoredPolicy: z.ZodObject<{
    policy: z.ZodObject<{
        version: z.ZodNumber;
        mode: z.ZodEnum<["monitor_only", "enforce"]>;
        dlp: z.ZodObject<{
            enabled: z.ZodBoolean;
            actions: z.ZodRecord<z.ZodEnum<["tckn", "vkn", "iban", "card", "email_bulk", "phone_bulk"]>, z.ZodEnum<["monitor", "warn", "mask", "block"]>>;
            allowedAiTools: z.ZodArray<z.ZodString, "many">;
        }, "strict", z.ZodTypeAny, {
            enabled: boolean;
            actions: Partial<Record<"tckn" | "vkn" | "iban" | "card" | "email_bulk" | "phone_bulk", "monitor" | "warn" | "mask" | "block">>;
            allowedAiTools: string[];
        }, {
            enabled: boolean;
            actions: Partial<Record<"tckn" | "vkn" | "iban" | "card" | "email_bulk" | "phone_bulk", "monitor" | "warn" | "mask" | "block">>;
            allowedAiTools: string[];
        }>;
        password: z.ZodObject<{
            enabled: z.ZodBoolean;
            idpDomains: z.ZodArray<z.ZodString, "many">;
            allowDomains: z.ZodArray<z.ZodString, "many">;
        }, "strict", z.ZodTypeAny, {
            enabled: boolean;
            idpDomains: string[];
            allowDomains: string[];
        }, {
            enabled: boolean;
            idpDomains: string[];
            allowDomains: string[];
        }>;
        phishing: z.ZodObject<{
            enabled: z.ZodBoolean;
            blocklistVersion: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            enabled: boolean;
            blocklistVersion: string;
        }, {
            enabled: boolean;
            blocklistVersion: string;
        }>;
        clickfix: z.ZodObject<{
            enabled: z.ZodBoolean;
            action: z.ZodEnum<["warn", "block"]>;
        }, "strict", z.ZodTypeAny, {
            action: "warn" | "block";
            enabled: boolean;
        }, {
            action: "warn" | "block";
            enabled: boolean;
        }>;
        privacyNoticeUrl: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        version: number;
        dlp: {
            enabled: boolean;
            actions: Partial<Record<"tckn" | "vkn" | "iban" | "card" | "email_bulk" | "phone_bulk", "monitor" | "warn" | "mask" | "block">>;
            allowedAiTools: string[];
        };
        clickfix: {
            action: "warn" | "block";
            enabled: boolean;
        };
        mode: "monitor_only" | "enforce";
        password: {
            enabled: boolean;
            idpDomains: string[];
            allowDomains: string[];
        };
        phishing: {
            enabled: boolean;
            blocklistVersion: string;
        };
        privacyNoticeUrl?: string | undefined;
    }, {
        version: number;
        dlp: {
            enabled: boolean;
            actions: Partial<Record<"tckn" | "vkn" | "iban" | "card" | "email_bulk" | "phone_bulk", "monitor" | "warn" | "mask" | "block">>;
            allowedAiTools: string[];
        };
        clickfix: {
            action: "warn" | "block";
            enabled: boolean;
        };
        mode: "monitor_only" | "enforce";
        password: {
            enabled: boolean;
            idpDomains: string[];
            allowDomains: string[];
        };
        phishing: {
            enabled: boolean;
            blocklistVersion: string;
        };
        privacyNoticeUrl?: string | undefined;
    }>;
    etag: z.ZodString;
}, "strict", z.ZodTypeAny, {
    policy: {
        version: number;
        dlp: {
            enabled: boolean;
            actions: Partial<Record<"tckn" | "vkn" | "iban" | "card" | "email_bulk" | "phone_bulk", "monitor" | "warn" | "mask" | "block">>;
            allowedAiTools: string[];
        };
        clickfix: {
            action: "warn" | "block";
            enabled: boolean;
        };
        mode: "monitor_only" | "enforce";
        password: {
            enabled: boolean;
            idpDomains: string[];
            allowDomains: string[];
        };
        phishing: {
            enabled: boolean;
            blocklistVersion: string;
        };
        privacyNoticeUrl?: string | undefined;
    };
    etag: string;
}, {
    policy: {
        version: number;
        dlp: {
            enabled: boolean;
            actions: Partial<Record<"tckn" | "vkn" | "iban" | "card" | "email_bulk" | "phone_bulk", "monitor" | "warn" | "mask" | "block">>;
            allowedAiTools: string[];
        };
        clickfix: {
            action: "warn" | "block";
            enabled: boolean;
        };
        mode: "monitor_only" | "enforce";
        password: {
            enabled: boolean;
            idpDomains: string[];
            allowDomains: string[];
        };
        phishing: {
            enabled: boolean;
            blocklistVersion: string;
        };
        privacyNoticeUrl?: string | undefined;
    };
    etag: string;
}>;
export declare const FlushState: z.ZodObject<{
    failures: z.ZodNumber;
    backoffUntil: z.ZodNumber;
}, "strict", z.ZodTypeAny, {
    failures: number;
    backoffUntil: number;
}, {
    failures: number;
    backoffUntil: number;
}>;
declare const SCHEMAS: {
    readonly device: z.ZodObject<{
        deviceId: z.ZodString;
        deviceSecret: z.ZodString;
        apiBaseUrl: z.ZodString;
        tenantId: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        deviceId: string;
        deviceSecret: string;
        apiBaseUrl: string;
        tenantId: string;
    }, {
        deviceId: string;
        deviceSecret: string;
        apiBaseUrl: string;
        tenantId: string;
    }>;
    readonly policy: z.ZodObject<{
        policy: z.ZodObject<{
            version: z.ZodNumber;
            mode: z.ZodEnum<["monitor_only", "enforce"]>;
            dlp: z.ZodObject<{
                enabled: z.ZodBoolean;
                actions: z.ZodRecord<z.ZodEnum<["tckn", "vkn", "iban", "card", "email_bulk", "phone_bulk"]>, z.ZodEnum<["monitor", "warn", "mask", "block"]>>;
                allowedAiTools: z.ZodArray<z.ZodString, "many">;
            }, "strict", z.ZodTypeAny, {
                enabled: boolean;
                actions: Partial<Record<"tckn" | "vkn" | "iban" | "card" | "email_bulk" | "phone_bulk", "monitor" | "warn" | "mask" | "block">>;
                allowedAiTools: string[];
            }, {
                enabled: boolean;
                actions: Partial<Record<"tckn" | "vkn" | "iban" | "card" | "email_bulk" | "phone_bulk", "monitor" | "warn" | "mask" | "block">>;
                allowedAiTools: string[];
            }>;
            password: z.ZodObject<{
                enabled: z.ZodBoolean;
                idpDomains: z.ZodArray<z.ZodString, "many">;
                allowDomains: z.ZodArray<z.ZodString, "many">;
            }, "strict", z.ZodTypeAny, {
                enabled: boolean;
                idpDomains: string[];
                allowDomains: string[];
            }, {
                enabled: boolean;
                idpDomains: string[];
                allowDomains: string[];
            }>;
            phishing: z.ZodObject<{
                enabled: z.ZodBoolean;
                blocklistVersion: z.ZodString;
            }, "strict", z.ZodTypeAny, {
                enabled: boolean;
                blocklistVersion: string;
            }, {
                enabled: boolean;
                blocklistVersion: string;
            }>;
            clickfix: z.ZodObject<{
                enabled: z.ZodBoolean;
                action: z.ZodEnum<["warn", "block"]>;
            }, "strict", z.ZodTypeAny, {
                action: "warn" | "block";
                enabled: boolean;
            }, {
                action: "warn" | "block";
                enabled: boolean;
            }>;
            privacyNoticeUrl: z.ZodOptional<z.ZodString>;
        }, "strict", z.ZodTypeAny, {
            version: number;
            dlp: {
                enabled: boolean;
                actions: Partial<Record<"tckn" | "vkn" | "iban" | "card" | "email_bulk" | "phone_bulk", "monitor" | "warn" | "mask" | "block">>;
                allowedAiTools: string[];
            };
            clickfix: {
                action: "warn" | "block";
                enabled: boolean;
            };
            mode: "monitor_only" | "enforce";
            password: {
                enabled: boolean;
                idpDomains: string[];
                allowDomains: string[];
            };
            phishing: {
                enabled: boolean;
                blocklistVersion: string;
            };
            privacyNoticeUrl?: string | undefined;
        }, {
            version: number;
            dlp: {
                enabled: boolean;
                actions: Partial<Record<"tckn" | "vkn" | "iban" | "card" | "email_bulk" | "phone_bulk", "monitor" | "warn" | "mask" | "block">>;
                allowedAiTools: string[];
            };
            clickfix: {
                action: "warn" | "block";
                enabled: boolean;
            };
            mode: "monitor_only" | "enforce";
            password: {
                enabled: boolean;
                idpDomains: string[];
                allowDomains: string[];
            };
            phishing: {
                enabled: boolean;
                blocklistVersion: string;
            };
            privacyNoticeUrl?: string | undefined;
        }>;
        etag: z.ZodString;
    }, "strict", z.ZodTypeAny, {
        policy: {
            version: number;
            dlp: {
                enabled: boolean;
                actions: Partial<Record<"tckn" | "vkn" | "iban" | "card" | "email_bulk" | "phone_bulk", "monitor" | "warn" | "mask" | "block">>;
                allowedAiTools: string[];
            };
            clickfix: {
                action: "warn" | "block";
                enabled: boolean;
            };
            mode: "monitor_only" | "enforce";
            password: {
                enabled: boolean;
                idpDomains: string[];
                allowDomains: string[];
            };
            phishing: {
                enabled: boolean;
                blocklistVersion: string;
            };
            privacyNoticeUrl?: string | undefined;
        };
        etag: string;
    }, {
        policy: {
            version: number;
            dlp: {
                enabled: boolean;
                actions: Partial<Record<"tckn" | "vkn" | "iban" | "card" | "email_bulk" | "phone_bulk", "monitor" | "warn" | "mask" | "block">>;
                allowedAiTools: string[];
            };
            clickfix: {
                action: "warn" | "block";
                enabled: boolean;
            };
            mode: "monitor_only" | "enforce";
            password: {
                enabled: boolean;
                idpDomains: string[];
                allowDomains: string[];
            };
            phishing: {
                enabled: boolean;
                blocklistVersion: string;
            };
            privacyNoticeUrl?: string | undefined;
        };
        etag: string;
    }>;
    readonly queue: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        type: z.ZodEnum<["dlp", "ai_usage", "password_reuse", "phishing_block", "phishing_warn", "clickfix", "extension_inventory", "heartbeat", "error"]>;
        ts: z.ZodString;
        domain: z.ZodOptional<z.ZodEffects<z.ZodString, string, string>>;
        aiTool: z.ZodOptional<z.ZodString>;
        action: z.ZodOptional<z.ZodEnum<["monitor", "warn", "warn_override", "mask", "block"]>>;
        channel: z.ZodOptional<z.ZodEnum<["paste", "submit", "file", "drop", "clipboard_write", "page", "navigation"]>>;
        counts: z.ZodOptional<z.ZodRecord<z.ZodEnum<["tckn", "vkn", "iban", "card", "email_bulk", "phone_bulk"]>, z.ZodNumber>>;
        overrideReason: z.ZodOptional<z.ZodString>;
        fileMeta: z.ZodOptional<z.ZodObject<{
            ext: z.ZodString;
            sizeKb: z.ZodNumber;
        }, "strict", z.ZodTypeAny, {
            ext: string;
            sizeKb: number;
        }, {
            ext: string;
            sizeKb: number;
        }>>;
        extensions: z.ZodOptional<z.ZodArray<z.ZodObject<{
            id: z.ZodString;
            name: z.ZodString;
            version: z.ZodString;
            permissions: z.ZodArray<z.ZodString, "many">;
            installType: z.ZodString;
        }, "strict", z.ZodTypeAny, {
            id: string;
            name: string;
            version: string;
            permissions: string[];
            installType: string;
        }, {
            id: string;
            name: string;
            version: string;
            permissions: string[];
            installType: string;
        }>, "many">>;
        errorCode: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        id: string;
        type: "dlp" | "ai_usage" | "password_reuse" | "phishing_block" | "phishing_warn" | "clickfix" | "extension_inventory" | "heartbeat" | "error";
        ts: string;
        domain?: string | undefined;
        aiTool?: string | undefined;
        action?: "monitor" | "warn" | "warn_override" | "mask" | "block" | undefined;
        channel?: "paste" | "submit" | "file" | "drop" | "clipboard_write" | "page" | "navigation" | undefined;
        counts?: Partial<Record<"tckn" | "vkn" | "iban" | "card" | "email_bulk" | "phone_bulk", number>> | undefined;
        overrideReason?: string | undefined;
        fileMeta?: {
            ext: string;
            sizeKb: number;
        } | undefined;
        extensions?: {
            id: string;
            name: string;
            version: string;
            permissions: string[];
            installType: string;
        }[] | undefined;
        errorCode?: string | undefined;
    }, {
        id: string;
        type: "dlp" | "ai_usage" | "password_reuse" | "phishing_block" | "phishing_warn" | "clickfix" | "extension_inventory" | "heartbeat" | "error";
        ts: string;
        domain?: string | undefined;
        aiTool?: string | undefined;
        action?: "monitor" | "warn" | "warn_override" | "mask" | "block" | undefined;
        channel?: "paste" | "submit" | "file" | "drop" | "clipboard_write" | "page" | "navigation" | undefined;
        counts?: Partial<Record<"tckn" | "vkn" | "iban" | "card" | "email_bulk" | "phone_bulk", number>> | undefined;
        overrideReason?: string | undefined;
        fileMeta?: {
            ext: string;
            sizeKb: number;
        } | undefined;
        extensions?: {
            id: string;
            name: string;
            version: string;
            permissions: string[];
            installType: string;
        }[] | undefined;
        errorCode?: string | undefined;
    }>, "many">;
    readonly flushState: z.ZodObject<{
        failures: z.ZodNumber;
        backoffUntil: z.ZodNumber;
    }, "strict", z.ZodTypeAny, {
        failures: number;
        backoffUntil: number;
    }, {
        failures: number;
        backoffUntil: number;
    }>;
    readonly blocklist: z.ZodObject<{
        version: z.ZodString;
        domains: z.ZodArray<z.ZodString, "many">;
    }, "strict", z.ZodTypeAny, {
        version: string;
        domains: string[];
    }, {
        version: string;
        domains: string[];
    }>;
    readonly pwSalt: z.ZodString;
    readonly pwHashes: z.ZodArray<z.ZodString, "many">;
    readonly aiVisits: z.ZodRecord<z.ZodString, z.ZodNumber>;
    readonly welcomeShown: z.ZodBoolean;
    /** Dev builds only: stands in for storage.managed (ROADMAP S1-06). */
    readonly devManagedConfig: z.ZodUnknown;
};
export type StorageKey = keyof typeof SCHEMAS;
export type StorageValue<K extends StorageKey> = z.infer<(typeof SCHEMAS)[K]>;
export declare function getItem<K extends StorageKey>(key: K): Promise<StorageValue<K> | undefined>;
export declare function setItem<K extends StorageKey>(key: K, value: StorageValue<K>): Promise<void>;
export declare function removeItem(key: StorageKey): Promise<void>;
export {};
