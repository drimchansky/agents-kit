-- migrate:up
ALTER TABLE items ADD COLUMN reorder_point integer;
ALTER TABLE import_rows ADD COLUMN reorder_point integer;

-- migrate:down
ALTER TABLE import_rows DROP COLUMN reorder_point;
ALTER TABLE items DROP COLUMN reorder_point;
