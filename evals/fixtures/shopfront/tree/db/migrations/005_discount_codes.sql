-- Discount codes and the discount recorded on each order

CREATE TABLE discount_codes (
  code               text PRIMARY KEY,
  kind               text NOT NULL CHECK (kind IN ('percent', 'fixed')),
  value              integer NOT NULL CHECK (value > 0),
  min_subtotal_cents integer NOT NULL DEFAULT 0,
  starts_at          timestamptz NOT NULL DEFAULT now(),
  ends_at            timestamptz,
  max_uses           integer,
  used_count         integer NOT NULL DEFAULT 0,
  created_at         timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE orders
  ADD COLUMN discount_cents integer NOT NULL DEFAULT 0,
  ADD COLUMN discount_code text REFERENCES discount_codes (code);
