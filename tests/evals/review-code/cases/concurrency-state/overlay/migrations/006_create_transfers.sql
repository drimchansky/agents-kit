-- migrate:up
CREATE TABLE transfers (
  id uuid PRIMARY KEY,
  source_id uuid NOT NULL REFERENCES warehouses (id),
  destination_id uuid NOT NULL REFERENCES warehouses (id),
  status text NOT NULL CHECK (status IN ('requested', 'in_transit', 'receiving', 'received', 'returned', 'cancelled', 'failed')),
  reference text,
  line_count integer NOT NULL,
  units integer NOT NULL,
  received_units integer,
  created_by text NOT NULL,
  created_at timestamptz NOT NULL,
  dispatched_at timestamptz,
  due_at timestamptz,
  closed_at timestamptz,
  error text,
  CHECK (source_id <> destination_id)
);

CREATE INDEX transfers_source_idx ON transfers (source_id, created_at DESC, id DESC);
CREATE INDEX transfers_destination_idx ON transfers (destination_id, created_at DESC, id DESC);
CREATE INDEX transfers_due_idx ON transfers (due_at, id) WHERE status = 'in_transit';
CREATE UNIQUE INDEX transfers_reference_idx ON transfers (source_id, reference) WHERE reference IS NOT NULL;

CREATE TABLE transfer_lines (
  transfer_id uuid NOT NULL REFERENCES transfers (id) ON DELETE CASCADE,
  line integer NOT NULL,
  sku text NOT NULL,
  sku_key text NOT NULL,
  name text NOT NULL,
  supplier_sku text,
  quantity integer NOT NULL CHECK (quantity > 0),
  received_quantity integer CHECK (received_quantity >= 0),
  PRIMARY KEY (transfer_id, line),
  UNIQUE (transfer_id, sku_key)
);

ALTER TABLE stock_movements ADD COLUMN transfer_id uuid;

-- migrate:down
ALTER TABLE stock_movements DROP COLUMN transfer_id;
DROP TABLE transfer_lines;
DROP TABLE transfers;
