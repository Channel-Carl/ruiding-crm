-- Optional service location fields for after-sales cases.
ALTER TABLE service_case ADD COLUMN province TEXT;
ALTER TABLE service_case ADD COLUMN city TEXT;
ALTER TABLE service_case ADD COLUMN address TEXT;
ALTER TABLE service_case ADD COLUMN is_online INTEGER CHECK (is_online IS NULL OR is_online IN (0, 1));
