-- Stock levels and the movement log

CREATE TABLE inventory_items (
  product_id    integer PRIMARY KEY,
  quantity      integer NOT NULL DEFAULT 0,
  reorder_level integer NOT NULL DEFAULT 0,
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE stock_movements (
  id         serial PRIMARY KEY,
  product_id integer NOT NULL,
  delta      integer NOT NULL,
  reason     text NOT NULL,
  note       text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX stock_movements_product_idx ON stock_movements (product_id, created_at DESC);
