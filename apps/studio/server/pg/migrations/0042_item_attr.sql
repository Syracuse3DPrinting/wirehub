-- Generated from specs/item-backbone.md §6.3. Never edit after release:
-- a change is a new migration (§6; migrations/CHECKSUMS).
-- 0042_item_attr — the custom attributes of every record, indexed for filters and sorts
-- (`/api/items?attr.<key>=…`). Derived by the commit from each record's `attributes`, never truth:
-- one row per attribute, text and/or a number (a quantity in the SI base unit of its dimension,
-- `@wirehub/model` `attribute-index.ts`). `item_attr_state` names the catalog version the rows are
-- current at; a hub with none (the first start after this migration, an import) builds them all,
-- and until then readers filter from the records.
CREATE TABLE studio.item_attr (
  org_id      uuid NOT NULL,
  record      uuid NOT NULL,
  key         text NOT NULL,
  text_value  text,
  num_value   double precision,
  PRIMARY KEY (record, key),
  FOREIGN KEY (org_id, record) REFERENCES studio.record (org_id, id) ON DELETE CASCADE
);
CREATE INDEX item_attr_num ON studio.item_attr (org_id, key, num_value);
CREATE INDEX item_attr_text ON studio.item_attr USING gin (text_value gin_trgm_ops);
CREATE INDEX item_attr_key_text ON studio.item_attr (org_id, key, lower(text_value));
CREATE TABLE studio.item_attr_state (
  org_id   uuid PRIMARY KEY REFERENCES studio.org,
  version  bigint NOT NULL
);
ALTER TABLE studio.item_attr ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.item_attr FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON studio.item_attr USING (org_id = studio.current_org()) WITH CHECK (org_id = studio.current_org());
ALTER TABLE studio.item_attr_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.item_attr_state FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON studio.item_attr_state USING (org_id = studio.current_org()) WITH CHECK (org_id = studio.current_org());
GRANT SELECT, INSERT, UPDATE, DELETE ON studio.item_attr, studio.item_attr_state TO studio_app;
GRANT SELECT ON studio.item_attr, studio.item_attr_state TO studio_ro;
