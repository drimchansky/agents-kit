-- migrate:up
ALTER TABLE items ADD COLUMN reorder_point integer;
ALTER TABLE import_rows ADD COLUMN reorder_point integer;

CREATE INDEX items_low_stock_idx ON items (warehouse_id, (quantity::numeric / reorder_point), sku_key) WHERE quantity <= reorder_point;

-- migrate:down
DROP INDEX items_low_stock_idx;
ALTER TABLE import_rows DROP COLUMN reorder_point;
ALTER TABLE items DROP COLUMN reorder_point;
