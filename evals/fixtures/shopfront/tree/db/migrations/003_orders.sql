-- Orders and their line items

CREATE TABLE orders (
  id                serial PRIMARY KEY,
  email             text NOT NULL,
  status            text NOT NULL DEFAULT 'pending',
  subtotal_cents    integer NOT NULL,
  shipping_cents    integer NOT NULL DEFAULT 0,
  total_cents       integer NOT NULL,
  ship_name         text NOT NULL,
  ship_line1        text NOT NULL,
  ship_line2        text,
  ship_city         text NOT NULL,
  ship_region       text,
  ship_postcode     text NOT NULL,
  ship_country      char(2) NOT NULL,
  payment_reference text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  paid_at           timestamptz
);

CREATE TABLE order_items (
  id               serial PRIMARY KEY,
  order_id         integer NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  product_id       integer NOT NULL,
  sku              text NOT NULL,
  name             text NOT NULL,
  unit_price_cents integer NOT NULL,
  quantity         integer NOT NULL CHECK (quantity > 0)
);

CREATE INDEX order_items_order_idx ON order_items (order_id);
CREATE INDEX orders_created_idx ON orders (created_at DESC);
