-- migrate:up
CREATE TABLE item_stock (
  item_id uuid NOT NULL REFERENCES items (id),
  location_id uuid NOT NULL REFERENCES locations (id),
  quantity integer NOT NULL CHECK (quantity >= 0),
  updated_at timestamptz NOT NULL,
  PRIMARY KEY (item_id, location_id)
);

CREATE INDEX item_stock_location_idx ON item_stock (location_id, item_id);

-- migrate:down
DROP TABLE item_stock;
