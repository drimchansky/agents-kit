-- migrate:up
CREATE TABLE locations (
  id uuid PRIMARY KEY,
  warehouse_id uuid NOT NULL REFERENCES warehouses (id),
  code text NOT NULL,
  code_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('storage', 'quarantine')),
  archived_at timestamptz,
  created_at timestamptz NOT NULL,
  UNIQUE (warehouse_id, code_key)
);

ALTER TABLE warehouses
  ADD COLUMN default_location_id uuid REFERENCES locations (id) DEFERRABLE INITIALLY DEFERRED;

-- migrate:down
ALTER TABLE warehouses DROP COLUMN default_location_id;
DROP TABLE locations;
