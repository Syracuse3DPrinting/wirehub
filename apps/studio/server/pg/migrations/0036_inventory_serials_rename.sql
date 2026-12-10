-- Generated from specs/postgres-backend.md §3 and docs/inventory.md. Never edit after release:
-- a change is a new migration (§6; migrations/CHECKSUMS).
-- 0036_inventory_serials_rename — unique serials per item, and a design rename the inventory follows
-- A serial names one good unit of an item: `inv_unit_serial` holds one row per serial a batch
-- carries, its primary key the uniqueness (two batches recorded at the same moment cannot both
-- take a serial), and an index by serial alone for finding a unit from a loose reference.
-- Written with its batch, once; serials recorded twice before this migration keep their first row.
CREATE TABLE studio.inv_unit_serial (
  org_id     uuid NOT NULL REFERENCES studio.org,
  item_kind  text NOT NULL,
  item_id    text NOT NULL,
  serial     text NOT NULL CHECK (length(serial) BETWEEN 1 AND 64),
  batch_id   text NOT NULL,
  n          integer NOT NULL CHECK (n >= 1),
  PRIMARY KEY (org_id, item_kind, item_id, serial),
  FOREIGN KEY (org_id, batch_id) REFERENCES studio.inv_batch (org_id, id)
);
CREATE INDEX inv_unit_serial_serial ON studio.inv_unit_serial (org_id, serial);

INSERT INTO studio.inv_unit_serial (org_id, item_kind, item_id, serial, batch_id, n)
SELECT b.org_id, b.item_kind, b.item_id, s.serial, b.id, s.n::integer
FROM studio.inv_batch b, unnest(b.serials) WITH ORDINALITY AS s(serial, n)
WHERE length(s.serial) BETWEEN 1 AND 64
ORDER BY b.at, b.id, s.n
ON CONFLICT DO NOTHING;

ALTER TABLE studio.inv_unit_serial ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.inv_unit_serial FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON studio.inv_unit_serial USING (org_id = studio.current_org()) WITH CHECK (org_id = studio.current_org());

-- written once, like the batch
GRANT SELECT, INSERT ON studio.inv_unit_serial TO studio_app;
GRANT SELECT ON studio.inv_unit_serial TO studio_ro;

-- A design renamed in the catalog: the inventory rows that name it follow, in the caller's
-- transaction and org. The ledger, batches, serials and unit tests stay insert-only for the app;
-- this is the one change made to them, and it changes only which id they name.
CREATE FUNCTION studio.inv_rename_design(from_id text, to_id text) RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = studio, pg_temp AS $$
DECLARE org uuid := studio.current_org();
BEGIN
  IF org IS NULL OR from_id IS NULL OR to_id IS NULL OR length(to_id) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'inv_rename_design: no org or a bad id';
  END IF;
  UPDATE studio.inv_lot SET item_id = to_id WHERE org_id = org AND item_kind = 'designs' AND item_id = from_id;
  UPDATE studio.inv_movement SET item_id = to_id WHERE org_id = org AND item_kind = 'designs' AND item_id = from_id;
  UPDATE studio.inv_batch SET item_id = to_id WHERE org_id = org AND item_kind = 'designs' AND item_id = from_id;
  UPDATE studio.inv_unit_serial SET item_id = to_id WHERE org_id = org AND item_kind = 'designs' AND item_id = from_id;
  UPDATE studio.inv_unit_test SET design_id = to_id WHERE org_id = org AND design_id = from_id;
  UPDATE studio.inv_reservation SET design_id = to_id WHERE org_id = org AND design_id = from_id;
  -- a build placing it as a sub-assembly names it on a line
  UPDATE studio.inv_reservation r SET lines = (
      SELECT jsonb_agg(CASE WHEN l -> 'item' ->> 'kind' = 'designs' AND l -> 'item' ->> 'id' = from_id
        THEN jsonb_set(l, '{item,id}', to_jsonb(to_id)) ELSE l END ORDER BY i)
      FROM jsonb_array_elements(r.lines) WITH ORDINALITY AS e(l, i))
    WHERE r.org_id = org AND jsonb_array_length(r.lines) > 0
      AND r.lines @> jsonb_build_array(jsonb_build_object('item', jsonb_build_object('kind', 'designs', 'id', from_id)));
END $$;
REVOKE ALL ON FUNCTION studio.inv_rename_design(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION studio.inv_rename_design(text, text) TO studio_app;
