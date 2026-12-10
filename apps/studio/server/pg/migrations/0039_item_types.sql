-- Generated from specs/postgres-backend.md §3 and specs/item-backbone.md §6.1. Never edit after release:
-- a change is a new migration (§6; migrations/CHECKSUMS).
-- 0039_item_types — custom item types and generic items (specs/item-backbone.md §6.1)
-- Two new storage kinds: `item-type` (a row of data/item-types.json) and `item`
-- (a row of data/items.json, every custom type in one list); `product` and
-- `device` are reserved for their own step. `entity.item_type` names a generic
-- item's type, kept from its record by a trigger (NULL = the list's built-in
-- type). Stock may be held of a custom item and of a kit. No row changes.
ALTER TABLE studio.entity DROP CONSTRAINT entity_kind_check;
ALTER TABLE studio.entity ADD CONSTRAINT entity_kind_check CHECK (kind IN (
  'design', 'connector', 'component', 'wire', 'pcba', 'body', 'interface',
  'mechanical', 'kit', 'wire-part', 'wire-recipe', 'vocab', 'build', 'depiction',
  'item', 'item-type', 'product', 'device'));
ALTER TABLE studio.entity ADD COLUMN item_type text;
CREATE INDEX entity_item_type ON studio.entity (org_id, item_type) WHERE item_type IS NOT NULL;

CREATE OR REPLACE FUNCTION studio.record_item_type() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.collection = '' THEN
    UPDATE studio.entity e SET item_type = NEW.body::jsonb ->> 'type'
     WHERE e.id = NEW.entity_id AND e.kind = 'item'
       AND e.item_type IS DISTINCT FROM NEW.body::jsonb ->> 'type';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER record_item_type AFTER INSERT OR UPDATE OF body ON studio.record
  FOR EACH ROW EXECUTE FUNCTION studio.record_item_type();

ALTER TABLE studio.inv_lot DROP CONSTRAINT inv_lot_item_kind_check;
ALTER TABLE studio.inv_lot ADD CONSTRAINT inv_lot_item_kind_check CHECK (item_kind IN ('connectors', 'wires', 'components', 'pcbas', 'mechanicals', 'designs', 'items', 'kits'));
ALTER TABLE studio.inv_batch DROP CONSTRAINT inv_batch_item_kind_check;
ALTER TABLE studio.inv_batch ADD CONSTRAINT inv_batch_item_kind_check CHECK (item_kind IN ('connectors', 'wires', 'components', 'pcbas', 'mechanicals', 'designs', 'items', 'kits'));
ALTER TABLE studio.inv_offer DROP CONSTRAINT inv_offer_item_kind_check;
ALTER TABLE studio.inv_offer ADD CONSTRAINT inv_offer_item_kind_check CHECK (item_kind IN ('connectors', 'wires', 'components', 'pcbas', 'mechanicals', 'designs', 'items', 'kits'));
