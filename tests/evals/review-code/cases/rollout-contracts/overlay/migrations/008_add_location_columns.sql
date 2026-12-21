-- migrate:up
ALTER TABLE stock_movements ADD COLUMN location_id uuid REFERENCES locations (id);
CREATE INDEX stock_movements_location_idx ON stock_movements (location_id, id);
ALTER TABLE import_rows ADD COLUMN location_id uuid REFERENCES locations (id);

-- migrate:down
ALTER TABLE import_rows DROP COLUMN location_id;
DROP INDEX stock_movements_location_idx;
ALTER TABLE stock_movements DROP COLUMN location_id;
