-- Sample data for local development. Loaded by scripts/seed.sh.

TRUNCATE order_items, orders, reservations, stock_movements, inventory_items, discount_codes, products, categories
  RESTART IDENTITY CASCADE;

INSERT INTO categories (slug, name, position) VALUES
  ('kitchen', 'Kitchen', 1),
  ('tableware', 'Tableware', 2),
  ('textiles', 'Textiles', 3),
  ('lighting', 'Lighting', 4),
  ('garden', 'Garden', 5);

INSERT INTO products (sku, slug, name, description, price_cents, category_id, featured) VALUES
  ('KIT-0101', 'stoneware-mixing-bowl', 'Stoneware Mixing Bowl', 'Hand-thrown mixing bowl with a speckled oatmeal glaze. 26 cm across.', 3800, 1, true),
  ('KIT-0102', 'beech-spoon-set', 'Beech Spoon Set', 'Three cooking spoons turned from Irish beech.', 1850, 1, false),
  ('KIT-0103', 'enamel-colander', 'Enamel Colander', 'Cream enamel colander with a navy rim.', 2600, 1, false),
  ('KIT-0104', 'linen-apron', 'Linen Apron', 'Washed linen apron with a cross-back strap. One size.', 4200, 1, true),
  ('KIT-0105', 'oak-chopping-board', 'Oak Chopping Board', 'End-grain oak board, oiled and ready to use. 40 x 28 cm.', 5400, 1, false),
  ('TAB-0201', 'dinner-plate-moss', 'Dinner Plate, Moss', 'Reactive-glaze dinner plate in moss green. 27 cm.', 1600, 2, true),
  ('TAB-0202', 'side-plate-moss', 'Side Plate, Moss', 'Matching side plate. 20 cm.', 1200, 2, false),
  ('TAB-0203', 'espresso-cup-pair', 'Espresso Cup Pair', 'Two small cups without handles, glazed inside only.', 2200, 2, false),
  ('TAB-0204', 'water-carafe', 'Water Carafe', 'Mouth-blown recycled glass carafe. Holds one litre.', 2900, 2, false),
  ('TAB-0205', 'brass-cutlery-set', 'Brushed Brass Cutlery Set', 'Sixteen-piece set for four.', 8900, 2, true),
  ('TEX-0301', 'wool-throw-heather', 'Wool Throw, Heather', 'Lambswool throw woven in Donegal. 140 x 180 cm.', 11500, 3, true),
  ('TEX-0302', 'linen-tea-towel-pair', 'Linen Tea Towel Pair', 'Two striped tea towels in heavyweight linen.', 1900, 3, false),
  ('TEX-0303', 'cotton-bath-sheet', 'Cotton Bath Sheet', 'Organic cotton, 600 gsm. Stone grey.', 3400, 3, false),
  ('TEX-0304', 'velvet-cushion-rust', 'Velvet Cushion, Rust', 'Cotton velvet cushion with a feather pad. 45 cm square.', 3900, 3, false),
  ('LIG-0401', 'ceramic-table-lamp', 'Ceramic Table Lamp', 'Glazed ceramic base with a natural linen shade.', 12900, 4, true),
  ('LIG-0402', 'beeswax-candle-pair', 'Beeswax Dinner Candles', 'Pair of hand-dipped beeswax candles. 25 cm.', 1400, 4, false),
  ('LIG-0403', 'brass-candlestick', 'Brass Candlestick', 'Solid brass candlestick with a weighted base.', 3200, 4, false),
  ('GAR-0501', 'terracotta-pot-large', 'Terracotta Pot, Large', 'Frost-proof terracotta pot with a saucer. 30 cm.', 2800, 5, false),
  ('GAR-0502', 'copper-watering-can', 'Copper Watering Can', 'Indoor watering can with a long spout. 1.2 litres.', 4600, 5, false),
  ('GAR-0503', 'seagrass-planter', 'Seagrass Planter', 'Woven seagrass planter with a waterproof liner.', 2400, 5, false);

INSERT INTO inventory_items (product_id, quantity, reorder_level)
SELECT id, 12 + (id * 7) % 30, 5 FROM products;

UPDATE inventory_items SET quantity = 2 WHERE product_id IN (5, 15);
UPDATE inventory_items SET quantity = 0 WHERE product_id = 19;

INSERT INTO stock_movements (product_id, delta, reason, note)
SELECT product_id, quantity, 'restock', 'Opening stock' FROM inventory_items WHERE quantity > 0;

INSERT INTO discount_codes (code, kind, value, min_subtotal_cents, ends_at, max_uses) VALUES
  ('WELCOME10', 'percent', 10, 0, NULL, NULL),
  ('SPRING5', 'fixed', 500, 4000, now() + interval '60 days', 200);
