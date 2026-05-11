CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE INDEX IF NOT EXISTS idx_search_entities_title_trgm
ON search_entities
USING GIN (title gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_search_entities_body_trgm
ON search_entities
USING GIN (body gin_trgm_ops);
