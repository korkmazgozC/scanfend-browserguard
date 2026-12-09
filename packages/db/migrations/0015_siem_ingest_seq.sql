-- 0015: SIEM export follows an ingest sequence instead of (received_at, id) plus a waiting time.
--
-- received_at is the START time of the ingest transaction. A transaction that committed late put
-- its rows behind a cursor that had already moved on; the worker therefore only read rows older
-- than 30 seconds and hoped every ingest was done by then. That is replaced by an order in which
-- a row can never appear behind the cursor:
--
--   * events.ingest_seq is assigned by a BEFORE INSERT trigger from one global sequence, AFTER the
--     trigger took a per-tenant advisory lock that is held until the transaction ends.
--   * For one tenant the lock intervals of two transactions never overlap, and a transaction takes
--     all of its sequence values while it holds the lock. So if a row of transaction A has a lower
--     ingest_seq than a row of transaction B (same tenant), A finished before B took the lock.
--     PostgreSQL makes a commit visible to new snapshots before it releases the transaction's
--     locks, so A is visible to every snapshot that can see B.
--   * The worker reads "ingest_seq > cursor ORDER BY ingest_seq" in one statement (one snapshot)
--     and moves the cursor to the highest value it delivered. Every row of the tenant with a
--     lower value was visible to that snapshot (or rolled back), every later row gets a higher
--     value: nothing is skipped, nothing is sent twice.
--
-- The price: ingest transactions of ONE tenant run one after the other (they are a few
-- milliseconds long). Different tenants do not wait for each other. Sequence values survive
-- pg_dump/restore, so cursors stay valid on a restored server.
--
-- The trigger function is SECURITY DEFINER so sbg_app needs no privilege on the sequence and a
-- caller-supplied ingest_seq is always overwritten.

SELECT assert_can_bypass_rls();

CREATE SEQUENCE events_ingest_seq AS bigint;

ALTER TABLE events ADD COLUMN ingest_seq bigint;

-- Existing rows keep the order the old cursor used, so each cursor can be converted exactly.
UPDATE events e SET ingest_seq = o.n
FROM (SELECT x.tenant_id, x.id, x.ts, row_number() OVER (ORDER BY x.received_at, x.id) AS n FROM events x) o
WHERE e.tenant_id = o.tenant_id AND e.id = o.id AND e.ts = o.ts;
SELECT setval('events_ingest_seq', (SELECT coalesce(max(ingest_seq), 0) + 1 FROM events), false);

ALTER TABLE events ALTER COLUMN ingest_seq SET NOT NULL;

CREATE FUNCTION events_assign_ingest_seq() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('events_ingest:' || NEW.tenant_id::text, 0));
  NEW.ingest_seq := nextval('events_ingest_seq');
  RETURN NEW;
END
$$;
REVOKE ALL ON FUNCTION events_assign_ingest_seq() FROM PUBLIC;

-- Declared on the partitioned table: PostgreSQL clones it to every existing partition and to
-- each partition attached later (events_create_partition).
CREATE TRIGGER events_ingest_seq BEFORE INSERT ON events
  FOR EACH ROW EXECUTE FUNCTION events_assign_ingest_seq();

CREATE INDEX events_tenant_ingest_idx ON events (tenant_id, ingest_seq);
DROP INDEX events_tenant_received_idx;

-- Cursor = ingest_seq of the last delivered event (0: nothing yet).
ALTER TABLE siem_settings ADD COLUMN cursor_seq bigint NOT NULL DEFAULT 0 CHECK (cursor_seq >= 0);
UPDATE siem_settings s SET cursor_seq = coalesce(
  (SELECT max(e.ingest_seq) FROM events e
   WHERE e.tenant_id = s.tenant_id AND (e.received_at, e.id) <= (s.cursor_received_at, s.cursor_id)),
  0);
ALTER TABLE siem_settings DROP COLUMN cursor_received_at;
ALTER TABLE siem_settings DROP COLUMN cursor_id;
