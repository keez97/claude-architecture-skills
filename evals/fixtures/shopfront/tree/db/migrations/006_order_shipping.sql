-- Shipping method, dispatch details and cancellation time

ALTER TABLE orders
  ADD COLUMN shipping_method text NOT NULL DEFAULT 'standard',
  ADD COLUMN tracking_number text,
  ADD COLUMN shipped_at timestamptz,
  ADD COLUMN cancelled_at timestamptz;

CREATE INDEX orders_status_idx ON orders (status, created_at DESC);
CREATE INDEX orders_email_idx ON orders (lower(email));
