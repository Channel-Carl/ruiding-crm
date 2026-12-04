-- Store reviewed associations without rewriting candidate or observation history.
ALTER TABLE acquisition_candidate ADD COLUMN lead_key TEXT;
