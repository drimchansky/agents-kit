-- migrate:up
CREATE TABLE webhook_subscriptions (
  id uuid PRIMARY KEY,
  warehouse_id uuid NOT NULL REFERENCES warehouses (id),
  url text NOT NULL,
  secret text NOT NULL,
  events text[] NOT NULL,
  failure_count integer NOT NULL DEFAULT 0,
  disabled_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX webhook_subscriptions_warehouse_idx ON webhook_subscriptions (warehouse_id);

CREATE TABLE webhook_deliveries (
  id uuid PRIMARY KEY,
  subscription_id uuid NOT NULL REFERENCES webhook_subscriptions (id) ON DELETE CASCADE,
  event text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'delivered', 'abandoned')),
  attempts integer NOT NULL DEFAULT 0,
  response_status integer,
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);

-- migrate:down
DROP TABLE webhook_deliveries;
DROP TABLE webhook_subscriptions;
