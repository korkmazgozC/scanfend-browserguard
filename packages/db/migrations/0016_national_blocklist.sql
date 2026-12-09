-- 0016: national malicious-address list as a source of global_blocklist_domains (ADR-0029).
--
-- The `intel` service fetches the list of T.C. Siber Güvenlik Başkanlığı once a day and stores the
-- newest entries here. Rows keep their origin in `source` ('tr-national') and the feed's own
-- timestamp in `listed_at`; rows inserted by hand have neither and are never touched by a refresh.
--
-- sbg_app keeps SELECT only on the table. The one write it may do is
-- intel_replace_tr_national(): it replaces the rows of that single source in one transaction
-- (a failed call leaves the previous list in place), cannot touch rows of another origin and
-- refuses more than 50,000 entries. The CHECK below is a second line behind the worker's own
-- host name validation.

ALTER TABLE global_blocklist_domains
  ADD COLUMN source text CHECK (source IS NULL OR source ~ '^[a-z0-9-]{1,32}$'),
  ADD COLUMN listed_at timestamptz,
  ADD CONSTRAINT global_blocklist_feed_domain_chk
    CHECK (source IS NULL OR (domain ~ '^[a-z0-9.-]+$' AND domain LIKE '%_._%'));

-- The order in which getBlocklist fills the room left by a tenant's own entries:
-- hand-curated rows first, then newest first.
CREATE INDEX global_blocklist_recent_idx
  ON global_blocklist_domains ((source IS NULL) DESC, (coalesce(listed_at, added_at)) DESC, domain);

CREATE FUNCTION intel_replace_tr_national(p_domains text[], p_listed_at timestamptz[]) RETURNS integer
LANGUAGE plpgsql STRICT SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  n integer;
BEGIN
  IF cardinality(p_domains) <> cardinality(p_listed_at) OR cardinality(p_domains) > 50000 THEN
    RAISE EXCEPTION 'intel_replace_tr_national: invalid input' USING ERRCODE = '22023';
  END IF;
  -- One refresh at a time.
  PERFORM pg_advisory_xact_lock(hashtextextended('intel:tr-national', 0));
  DELETE FROM global_blocklist_domains WHERE source = 'tr-national';
  -- A domain that is also listed by hand keeps its hand-made row.
  INSERT INTO global_blocklist_domains (domain, source, listed_at)
  SELECT DISTINCT ON (u.d) u.d, 'tr-national', u.t
  FROM unnest(p_domains, p_listed_at) AS u(d, t)
  WHERE u.d IS NOT NULL AND u.t IS NOT NULL
  ORDER BY u.d, u.t DESC
  ON CONFLICT (domain) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;
REVOKE ALL ON FUNCTION intel_replace_tr_national(text[], timestamptz[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION intel_replace_tr_national(text[], timestamptz[]) TO sbg_app;
