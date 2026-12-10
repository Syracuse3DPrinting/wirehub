-- Generated from specs/item-backbone.md §5.2–§5.3, §6.1. Never edit after release:
-- a change is a new migration (§6; migrations/CHECKSUMS).
-- 0041_structure_line — the structure every parent emits (a design's folded parts, a kit's
-- contents, a board's own connectors), derived by the commit from the records: never truth.
-- parent_rev -1 is the working copy (saved design versions start at 0); a saved version's lines
-- are written once, at save.
-- A child is named by kind and slug as the record does; `child` is its entity once it exists
-- (a line naming a record the catalog does not have keeps child NULL, as ref_dangling does).
CREATE TABLE studio.structure_line (
  org_id        uuid NOT NULL,
  parent        uuid NOT NULL,
  parent_rev    integer NOT NULL DEFAULT -1 CHECK (parent_rev >= -1),
  line_key      text NOT NULL,
  ord           integer NOT NULL,              -- the order the parent emits its lines in
  child         uuid,
  child_kind    text NOT NULL,
  child_slug    text NOT NULL,
  child_rev     integer,
  child_variant text,
  qty           numeric NOT NULL,
  uom           text NOT NULL CHECK (uom IN ('ea', 'set', 'mm', 'm', 'g', 'kg', 'ml', 'l', 'cm2')),
  refs          text[],
  within_key    text,                         -- delivered inside the parent's line with this key
  line          json NOT NULL,                -- the whole StructureLine, as the model emits it
  PRIMARY KEY (parent, parent_rev, line_key),
  FOREIGN KEY (org_id, parent) REFERENCES studio.entity (org_id, id) ON DELETE CASCADE
);
CREATE INDEX structure_line_child ON studio.structure_line (org_id, child, child_rev);
CREATE INDEX structure_line_dangling ON studio.structure_line (org_id, child_kind, child_slug) WHERE child IS NULL;
-- the catalog version the lines were last derived at; no row (or an older version) = not current,
-- and readers fall back to the model
CREATE TABLE studio.structure_state (
  org_id   uuid PRIMARY KEY REFERENCES studio.org,
  version  bigint NOT NULL
);
ALTER TABLE studio.structure_line ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.structure_line FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON studio.structure_line USING (org_id = studio.current_org()) WITH CHECK (org_id = studio.current_org());
ALTER TABLE studio.structure_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.structure_state FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON studio.structure_state USING (org_id = studio.current_org()) WITH CHECK (org_id = studio.current_org());
GRANT SELECT, INSERT, UPDATE, DELETE ON studio.structure_line, studio.structure_state TO studio_app;
GRANT SELECT ON studio.structure_line, studio.structure_state TO studio_ro;
