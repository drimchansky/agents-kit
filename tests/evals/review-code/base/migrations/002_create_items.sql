-- migrate:up
CREATE TABLE items (
  id uuid PRIMARY KEY,
  warehouse_id uuid NOT NULL REFERENCES warehouses (id),
  sku text NOT NULL,
  sku_key text NOT NULL,
  name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity >= 0),
  supplier_sku text,
  updated_at timestamptz NOT NULL,
  UNIQUE (warehouse_id, sku_key)
);

CREATE TABLE stock_movements (
  id bigserial PRIMARY KEY,
  item_id uuid NOT NULL REFERENCES items (id),
  delta integer NOT NULL CHECK (delta <> 0),
  reason text NOT NULL,
  import_id uuid,
  occurred_at timestamptz NOT NULL
);

CREATE INDEX stock_movements_item_time_idx ON stock_movements (item_id, occurred_at);

-- migrate:down
DROP TABLE stock_movements;
DROP TABLE items;
