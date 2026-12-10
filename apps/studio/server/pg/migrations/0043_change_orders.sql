-- Generated from specs/change-orders.md §1. Never edit after release:
-- a change is a new migration (§6; migrations/CHECKSUMS).
-- 0043_change_orders — change orders and deviations (light change control)
-- A change record names catalog records and their revisions; it is not catalog data itself: no
-- change set, catalog export or git mirror reads these tables. The thread (`change_event`) is
-- append-only for the app.
CREATE TABLE studio.change_record (
  org_id      uuid NOT NULL REFERENCES studio.org,
  id          text NOT NULL CHECK (id ~ '^chg-[0-9a-f]{10}$'),
  kind        text NOT NULL CHECK (kind IN ('order', 'deviation')),
  number      text NOT NULL CHECK (length(number) BETWEEN 1 AND 64),
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  reason      text NOT NULL DEFAULT '' CHECK (length(reason) <= 4000),
  status      text NOT NULL CHECK (status IN ('draft', 'review', 'approved', 'released', 'rejected', 'cancelled')),
  reviewers   jsonb NOT NULL DEFAULT '[]' CHECK (jsonb_typeof(reviewers) = 'array' AND pg_column_size(reviewers) <= 16384),
  -- a deviation's scope: { qty?, batches?, serials?, until? }
  scope       jsonb CHECK (scope IS NULL OR (jsonb_typeof(scope) = 'object' AND pg_column_size(scope) <= 16384)),
  expires     date,
  created_by  text NOT NULL CHECK (length(created_by) <= 320),
  created_email text CHECK (length(created_email) <= 320),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz,
  version     integer NOT NULL DEFAULT 1,
  PRIMARY KEY (org_id, id),
  UNIQUE (org_id, number)
);
CREATE INDEX change_record_status ON studio.change_record (org_id, status);

CREATE TABLE studio.change_item (
  org_id      uuid NOT NULL,
  change_id   text NOT NULL,
  position    integer NOT NULL CHECK (position >= 0),
  -- the record key notes and history use: design:<id>, definition:<kind>:<id>
  record      text NOT NULL CHECK (length(record) BETWEEN 3 AND 300),
  from_rev    integer CHECK (from_rev >= 0),
  to_rev      integer CHECK (to_rev >= 0),
  disposition text CHECK (disposition IN ('use-as-is', 'rework', 'scrap', 'none')),
  note        text CHECK (length(note) <= 2000),
  -- the content hash of to_rev when the order was submitted
  to_hash     text CHECK (length(to_hash) <= 80),
  PRIMARY KEY (org_id, change_id, record),
  FOREIGN KEY (org_id, change_id) REFERENCES studio.change_record (org_id, id) ON DELETE CASCADE
);
CREATE INDEX change_item_record ON studio.change_item (org_id, record);

CREATE TABLE studio.change_event (
  org_id      uuid NOT NULL,
  change_id   text NOT NULL,
  seq         bigint GENERATED ALWAYS AS IDENTITY,
  at          timestamptz NOT NULL DEFAULT now(),
  actor       text NOT NULL CHECK (length(actor) <= 320),
  actor_email text CHECK (length(actor_email) <= 320),
  action      text NOT NULL CHECK (action IN ('created', 'edited', 'submitted', 'approved', 'rejected', 'withdrawn', 'reopened', 'released', 'cancelled', 'comment')),
  comment     text CHECK (length(comment) <= 4000),
  PRIMARY KEY (org_id, change_id, seq),
  FOREIGN KEY (org_id, change_id) REFERENCES studio.change_record (org_id, id) ON DELETE CASCADE
);

ALTER TABLE studio.change_record ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.change_record FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON studio.change_record USING (org_id = studio.current_org()) WITH CHECK (org_id = studio.current_org());
ALTER TABLE studio.change_item ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.change_item FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON studio.change_item USING (org_id = studio.current_org()) WITH CHECK (org_id = studio.current_org());
ALTER TABLE studio.change_event ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.change_event FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON studio.change_event USING (org_id = studio.current_org()) WITH CHECK (org_id = studio.current_org());
GRANT SELECT, INSERT, UPDATE, DELETE ON studio.change_record, studio.change_item TO studio_app;
GRANT SELECT, INSERT ON studio.change_event TO studio_app;
GRANT SELECT ON studio.change_record, studio.change_item, studio.change_event TO studio_ro;
