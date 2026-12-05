-- History is private to the browser that made it. Each row belongs to the
-- SHA-256 hash of an anonymous visitor cookie (see backend/src/visitor.ts).
-- Rows written before this migration keep an empty owner, so they no longer
-- appear in anyone's history; their report links still open.
ALTER TABLE analyses ADD COLUMN visitor_hash TEXT NOT NULL DEFAULT '';

-- Every list, previous-score and delete query now filters by owner first.
DROP INDEX idx_analyses_analyzed_at;
DROP INDEX idx_analyses_url_analyzed_at;
CREATE INDEX idx_analyses_visitor_analyzed_at ON analyses (visitor_hash, analyzed_at DESC);
CREATE INDEX idx_analyses_visitor_url_analyzed_at ON analyses (visitor_hash, url, analyzed_at DESC);
