-- Stock held for showroom and phone customers

ALTER TABLE inventory_items
  ADD COLUMN reserved integer NOT NULL DEFAULT 0 CHECK (reserved >= 0);

CREATE TABLE reservations (
  id          serial PRIMARY KEY,
  product_id  integer NOT NULL REFERENCES inventory_items (product_id),
  quantity    integer NOT NULL CHECK (quantity > 0),
  status      text NOT NULL DEFAULT 'active',
  held_for    text NOT NULL,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz
);

CREATE INDEX reservations_active_idx ON reservations (expires_at) WHERE status = 'active';
CREATE INDEX reservations_product_idx ON reservations (product_id);
