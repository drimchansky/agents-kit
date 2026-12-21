-- migrate:up
CREATE TABLE low_stock_alerts (
  id uuid PRIMARY KEY,
  warehouse_id uuid NOT NULL REFERENCES warehouses (id),
  item_id uuid NOT NULL REFERENCES items (id),
  sku_key text NOT NULL,
  import_id uuid REFERENCES imports (id),
  quantity integer NOT NULL,
  reorder_point integer NOT NULL,
  raised_at timestamptz NOT NULL,
  cleared_at timestamptz
);

CREATE UNIQUE INDEX low_stock_alerts_open_item_idx ON low_stock_alerts (item_id) WHERE cleared_at IS NULL;
CREATE INDEX low_stock_alerts_open_list_idx ON low_stock_alerts (warehouse_id, raised_at DESC, sku_key) WHERE cleared_at IS NULL;

-- migrate:down
DROP TABLE low_stock_alerts;
