ALTER TABLE acquisition_candidate ADD COLUMN watched INTEGER NOT NULL DEFAULT 0
  CONSTRAINT acquisition_candidate_watched CHECK (watched IN (0, 1));
