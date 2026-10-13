-- 2026-10-13: user-approved product identity includes specification/configuration.
ALTER TABLE product ADD COLUMN specification TEXT NOT NULL DEFAULT '';
ALTER TABLE product ADD COLUMN specification_normalized TEXT NOT NULL DEFAULT '';
DROP INDEX uq_product_brand_model;
CREATE UNIQUE INDEX uq_product_brand_model_specification
  ON product(brand_normalized, model_normalized, specification_normalized);
