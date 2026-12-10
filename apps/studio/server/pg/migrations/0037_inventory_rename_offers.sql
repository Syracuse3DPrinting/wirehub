-- Generated from specs/postgres-backend.md §3 and docs/inventory.md. Never edit after release:
-- a change is a new migration (§6; migrations/CHECKSUMS).
-- 0037_inventory_rename_offers — a design rename carries its supplier offers too
-- Same function as 0036 plus the offers of the design (`inv_offer`), so the rename the catalog
-- commit runs in its own transaction (`pg/commit.ts`) moves everything the inventory holds of it.
CREATE OR REPLACE FUNCTION studio.inv_rename_design(from_id text, to_id text) RETURNS void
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
  UPDATE studio.inv_offer SET item_id = to_id WHERE org_id = org AND item_kind = 'designs' AND item_id = from_id;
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
