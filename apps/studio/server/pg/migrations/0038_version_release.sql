-- Generated from specs/postgres-backend.md §3 and specs/design-versions.md. Never edit after release:
-- a change is a new migration (§6; migrations/CHECKSUMS).
-- 0038_version_release — release is a recorded step on a saved version (format 3)
-- A locked revision stays frozen. Besides a rename (b), what may change on one:
--   (a) an unlock: adds `unlocked` and one `unlock` entry — never on a released
--       revision (a recorded `release`, or an approval);
--   (c) an approval step: `approval` set or replaced, `release` added by an
--       approve (from format 3 on), and one `submit`, `approve` or `reject` entry;
--   (d) a release: `release` added and one `release` entry, on a revision not
--       released yet; a working target: `target` added and one `target` entry.
-- Data is not touched: a revision saved before keeps the meaning it had (the
-- application reads older formats as released on save when approvals are off).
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
  IF step IN ('submit', 'approve', 'reject')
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
