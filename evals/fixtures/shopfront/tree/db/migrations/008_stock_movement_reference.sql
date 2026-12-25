-- Link stock movements to the order or reservation that caused them

ALTER TABLE stock_movements
  ADD COLUMN order_id integer,
  ADD COLUMN reservation_id integer;

CREATE INDEX stock_movements_order_idx ON stock_movements (order_id) WHERE order_id IS NOT NULL;
