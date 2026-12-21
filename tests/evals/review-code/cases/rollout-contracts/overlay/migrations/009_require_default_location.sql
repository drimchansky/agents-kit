-- migrate:up
ALTER TABLE warehouses ALTER COLUMN default_location_id SET NOT NULL;

-- migrate:down
ALTER TABLE warehouses ALTER COLUMN default_location_id DROP NOT NULL;
