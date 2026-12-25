-- Featured flag for the home page and indexes for search

ALTER TABLE products
  ADD COLUMN featured boolean NOT NULL DEFAULT false;

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX products_name_trgm_idx ON products USING gin (name gin_trgm_ops);
CREATE INDEX products_featured_idx ON products (featured) WHERE featured AND active;
