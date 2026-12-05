-- One row per analysis run. History, score delta (previous run of the same
-- URL), per-domain trends and shareable reports are all read from this table.
CREATE TABLE analyses (
  id                 TEXT PRIMARY KEY,           -- random UUID, exposed as "_id"
  url                TEXT NOT NULL,              -- URL as the user entered it
  analyzed_at        TEXT NOT NULL,              -- ISO 8601 UTC, sorts as text
  title              TEXT NOT NULL DEFAULT '',
  meta_description   TEXT NOT NULL DEFAULT '',
  h1                 TEXT NOT NULL DEFAULT '[]', -- JSON array of strings
  h2                 TEXT NOT NULL DEFAULT '[]', -- JSON array of strings
  og_title           TEXT NOT NULL DEFAULT '',
  og_description     TEXT NOT NULL DEFAULT '',
  og_image           TEXT NOT NULL DEFAULT '',
  canonical_url      TEXT NOT NULL DEFAULT '',
  image_count        INTEGER NOT NULL DEFAULT 0,
  images_without_alt INTEGER NOT NULL DEFAULT 0,
  word_count         INTEGER NOT NULL DEFAULT 0,
  score              INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  score_breakdown    TEXT NOT NULL DEFAULT '[]'  -- JSON array of {label, points, maxPoints, passed}
);

-- History list, newest first.
CREATE INDEX idx_analyses_analyzed_at ON analyses (analyzed_at DESC);

-- Previous score for the same URL.
CREATE INDEX idx_analyses_url_analyzed_at ON analyses (url, analyzed_at DESC);
