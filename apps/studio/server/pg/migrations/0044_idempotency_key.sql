-- Generated from specs/postgres-backend.md §3 and docs/integration.md. Never edit after release:
-- a change is a new migration (§6; migrations/CHECKSUMS).
-- 0044_idempotency_key — the answers of POSTs sent with an Idempotency-Key (server/idempotency.ts).
-- One row per caller (an API token, else the person) and key: the request's fingerprint and, once
-- it finished, its answer. Not catalog data: no change set, export or git mirror reads it. Rows
-- older than 24 hours are dead (never answered) and removed by the worker's daily blob-gc job.
CREATE TABLE studio.idempotency_key (
  org_id       uuid NOT NULL REFERENCES studio.org,
  caller       text NOT NULL CHECK (length(caller) BETWEEN 1 AND 400),
  key          text NOT NULL CHECK (length(key) BETWEEN 1 AND 200),
  fingerprint  text NOT NULL CHECK (length(fingerprint) = 64),
  state        text NOT NULL CHECK (state IN ('running', 'done')),
  status       integer CHECK (status BETWEEN 100 AND 599),
  answer       jsonb,
  created_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, caller, key),
  CHECK ((state = 'done') = (answer IS NOT NULL AND status IS NOT NULL))
);
CREATE INDEX idempotency_key_created ON studio.idempotency_key (org_id, created_at);
ALTER TABLE studio.idempotency_key ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.idempotency_key FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON studio.idempotency_key USING (org_id = studio.current_org()) WITH CHECK (org_id = studio.current_org());
GRANT SELECT, INSERT, UPDATE, DELETE ON studio.idempotency_key TO studio_app;
GRANT SELECT ON studio.idempotency_key TO studio_ro;
