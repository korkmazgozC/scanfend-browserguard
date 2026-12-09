// Write path of the national malicious-address list (ADR-0029). sbg_app has SELECT only on
// global_blocklist_domains; the one write it may do is intel_replace_tr_national() (0016), which
// replaces the rows of that single source atomically and leaves every other row alone.
import type pg from 'pg';

export interface IntelDomain {
  domain: string;
  /** ISO 8601 instant. */
  listedAt: string;
}

export interface IntelStatus {
  domains: number;
  /** ISO 8601 instant of the last successful refresh; null when there never was one. */
  refreshedAt: string | null;
}

export interface IntelStore {
  /** Replaces the whole national list in one transaction; returns the number of stored rows. */
  replaceTrNational(domains: readonly IntelDomain[]): Promise<number>;
  status(): Promise<IntelStatus>;
}

export class PgIntelStore implements IntelStore {
  constructor(private readonly pool: pg.Pool) {}

  async replaceTrNational(domains: readonly IntelDomain[]): Promise<number> {
    const res = await this.pool.query<{ n: number }>('SELECT intel_replace_tr_national($1::text[], $2::timestamptz[]) AS n', [
      domains.map((d) => d.domain),
      domains.map((d) => d.listedAt),
    ]);
    return res.rows[0]?.n ?? 0;
  }

  async status(): Promise<IntelStatus> {
    const res = await this.pool.query<{ n: number; at: Date | null }>(
      "SELECT count(*)::int AS n, max(added_at) AS at FROM global_blocklist_domains WHERE source = 'tr-national'",
    );
    const row = res.rows[0];
    return { domains: row?.n ?? 0, refreshedAt: row?.at?.toISOString() ?? null };
  }
}
