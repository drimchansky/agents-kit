-- migrate:up
CREATE TABLE imports (
  id uuid PRIMARY KEY,
  warehouse_id uuid NOT NULL REFERENCES warehouses (id),
  status text NOT NULL CHECK (status IN ('previewed', 'confirmed', 'applied', 'failed')),
  filename text NOT NULL,
  row_count integer NOT NULL,
  fingerprint text NOT NULL,
  base_stock_version integer NOT NULL,
  summary jsonb NOT NULL,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL,
  confirmed_at timestamptz,
  applied_at timestamptz,
  error text
);

CREATE INDEX imports_warehouse_created_idx ON imports (warehouse_id, created_at DESC);

CREATE TABLE import_rows (
  import_id uuid NOT NULL REFERENCES imports (id) ON DELETE CASCADE,
  line integer NOT NULL,
  sku text NOT NULL,
  sku_key text NOT NULL,
  name text NOT NULL,
  quantity integer NOT NULL CHECK (quantity >= 0),
  supplier_sku text,
  action text NOT NULL CHECK (action IN ('create', 'update', 'unchanged')),
  PRIMARY KEY (import_id, line)
);

ALTER TABLE stock_movements
  ADD CONSTRAINT stock_movements_import_fk FOREIGN KEY (import_id) REFERENCES imports (id);

-- migrate:down
ALTER TABLE stock_movements DROP CONSTRAINT stock_movements_import_fk;
DROP TABLE import_rows;
DROP TABLE imports;
