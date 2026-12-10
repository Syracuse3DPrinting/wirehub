-- Generated from specs/item-backbone.md §4.2, §6.1. Never edit after release:
-- a change is a new migration (§6; migrations/CHECKSUMS).
-- 0040_item_revision — one revision engine: frozen revisions of every non-design item
-- A saved item revision (`ItemRevisionFile`, `wirehub/item-revision@1`) is never deleted. An
-- UPDATE may only add `release`, `target`, `approval` or `standing` and append history lines, and
-- none at all once it is released (a recorded `release`, or an approval). The application checks
-- the same rule first (`itemRevisionChangeProblem`, `refuseAppendOnlyRewrites`).
-- Old histories (`data/revisions/<list>/<id>.json`, catalog_doc rows) are not touched here: the
-- application converts them (`POST /api/admin/convert-revisions`, also run at start) and keeps them
-- readable until an owner removes them.
CREATE TABLE studio.item_revision (
  id          uuid PRIMARY KEY DEFAULT uuidv7(),
  org_id      uuid NOT NULL,
  item_id     uuid NOT NULL,                 -- the item's entity (connector, pcba, …)
  rev         integer NOT NULL CHECK (rev >= 1),
  body        json NOT NULL,                 -- ItemRevisionFile, JSON.stringify
  doc         jsonb GENERATED ALWAYS AS (body::jsonb) STORED,
  etag        text GENERATED ALWAYS AS (studio.content_etag(body::text)) STORED,
  released    boolean GENERATED ALWAYS AS ((body::jsonb -> 'release') IS NOT NULL
                                           OR coalesce(body::jsonb #>> '{approval,state}' = 'approved', false)) STORED,
  created_at  timestamptz NOT NULL DEFAULT now(),
  created_by  uuid REFERENCES studio.person,
  FOREIGN KEY (org_id, item_id) REFERENCES studio.entity (org_id, id) ON DELETE RESTRICT,
  UNIQUE (item_id, rev),
  UNIQUE (org_id, id),
  CHECK ((body::jsonb ->> 'rev')::int = rev)
);
CREATE INDEX item_revision_released ON studio.item_revision (org_id, item_id) WHERE released;

CREATE FUNCTION studio.guard_item_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  o jsonb := OLD.body::jsonb;
  n jsonb;
  kept jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'revision % of item % is saved and cannot be deleted', OLD.rev, OLD.item_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  n := NEW.body::jsonb;
  IF NEW.rev <> OLD.rev OR NEW.org_id <> OLD.org_id OR NEW.item_id <> OLD.item_id THEN
    RAISE EXCEPTION 'revision % of item %: rev, item and org are immutable', OLD.rev, OLD.item_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF n = o THEN RETURN NEW; END IF;
  IF OLD.released THEN
    RAISE EXCEPTION 'revision % of item % is released and cannot be changed', OLD.rev, OLD.item_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT coalesce(jsonb_agg(e ORDER BY i), '[]'::jsonb) INTO kept
    FROM jsonb_array_elements(n -> 'history') WITH ORDINALITY AS t(e, i)
   WHERE i <= jsonb_array_length(o -> 'history');
  IF (n - 'release' - 'target' - 'approval' - 'standing' - 'history') = (o - 'release' - 'target' - 'approval' - 'standing' - 'history')
     AND kept = (o -> 'history')
     AND jsonb_array_length(n -> 'history') > jsonb_array_length(o -> 'history')
     AND ((o -> 'target') IS NULL OR (n -> 'target') = (o -> 'target')) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'revision % of item % is saved: only a release, a target mark, an approval step or a standing may be added', OLD.rev, OLD.item_id USING ERRCODE = 'integrity_constraint_violation';
END $$;
CREATE TRIGGER item_revision_guard BEFORE UPDATE OR DELETE ON studio.item_revision FOR EACH ROW EXECUTE FUNCTION studio.guard_item_revision();
CREATE TRIGGER item_revision_audit AFTER INSERT OR UPDATE OR DELETE ON studio.item_revision FOR EACH ROW EXECUTE FUNCTION studio.audit_row();

ALTER TABLE studio.item_revision ENABLE ROW LEVEL SECURITY;
ALTER TABLE studio.item_revision FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON studio.item_revision USING (org_id = studio.current_org()) WITH CHECK (org_id = studio.current_org());
-- the app inserts and adds release steps; it never deletes (the guard refuses it too)
GRANT SELECT, INSERT, UPDATE ON studio.item_revision TO studio_app;
GRANT SELECT ON studio.item_revision TO studio_ro;

-- design_revision: a released revision takes no approval step either (released is immutable;
-- 0038 already refused an unlock and a second release of one). Otherwise as 0038.
CREATE OR REPLACE FUNCTION studio.guard_revision() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  o jsonb := OLD.body::jsonb;
  n jsonb;
  kept jsonb;
  step text;
  released boolean;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.locked THEN RAISE EXCEPTION 'revision % of design % is locked and cannot be deleted', OLD.rev, OLD.design_id USING ERRCODE = 'integrity_constraint_violation'; END IF;
    RETURN OLD;
  END IF;
  IF NOT OLD.locked THEN RETURN NEW; END IF;
  n := NEW.body::jsonb;
  IF NEW.rev <> OLD.rev OR NEW.org_id <> OLD.org_id THEN
    RAISE EXCEPTION 'revision % is locked: rev and org are immutable', OLD.rev USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- (b) rename
  IF (n #- '{designId}' #- '{design,id}') = (o #- '{designId}' #- '{design,id}') THEN RETURN NEW; END IF;
  SELECT coalesce(jsonb_agg(e ORDER BY i), '[]'::jsonb) INTO kept
    FROM jsonb_array_elements(n -> 'history') WITH ORDINALITY AS t(e, i)
   WHERE i <= jsonb_array_length(o -> 'history');
  IF NEW.design_id <> OLD.design_id
     OR kept <> (o -> 'history')
     OR jsonb_array_length(n -> 'history') <> jsonb_array_length(o -> 'history') + 1 THEN
    RAISE EXCEPTION 'revision % of design % is locked: unlock it first', OLD.rev, OLD.design_id USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  step := n -> 'history' -> -1 ->> 'action';
  released := (o -> 'release') IS NOT NULL OR coalesce((o -> 'approval' ->> 'state') = 'approved', false);
  -- (a) unlock, of a revision not released
  IF step = 'unlock' AND NOT released
     AND (n -> 'unlocked') IS NOT NULL
     AND (n - 'unlocked' - 'history') = (o - 'history') THEN
    RETURN NEW;
  END IF;
  -- (c) an approval step
  IF step IN ('submit', 'approve', 'reject') AND NOT released
     AND (n -> 'unlocked') IS NULL
     AND (n -> 'approval') IS NOT NULL
     AND (n - 'approval' - 'release' - 'history') = (o - 'approval' - 'release' - 'history')
     AND ((n -> 'release') IS NOT DISTINCT FROM (o -> 'release') OR (step = 'approve' AND (o -> 'release') IS NULL)) THEN
    RETURN NEW;
  END IF;
  -- (d) a release or a working target, of a revision not released
  IF step IN ('release', 'target') AND NOT released
     AND (n -> 'unlocked') IS NULL
     AND (n - 'release' - 'target' - 'history') = (o - 'release' - 'target' - 'history')
     AND ((step = 'release' AND (n -> 'release') IS NOT NULL AND (n -> 'target') IS NOT DISTINCT FROM (o -> 'target'))
       OR (step = 'target' AND (n -> 'target') IS NOT NULL AND (o -> 'target') IS NULL AND (n -> 'release') IS NULL)) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'revision % of design % is locked: unlock it first', OLD.rev, OLD.design_id USING ERRCODE = 'integrity_constraint_violation';
END $$;
