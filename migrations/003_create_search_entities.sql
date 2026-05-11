CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS search_entities (
    id          UUID NOT NULL DEFAULT gen_random_uuid(),
    project_id  TEXT NOT NULL,
    entity_type TEXT NOT NULL DEFAULT 'product',
    title       TEXT NOT NULL,
    body        TEXT,
    search_text TSVECTOR GENERATED ALWAYS AS (
                    to_tsvector('english', coalesce(title, '') || ' ' || coalesce(body, ''))
                ) STORED,
    embedding   vector(384),
    metadata    JSONB NOT NULL DEFAULT '{}',
    source_id   TEXT NOT NULL,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (id, project_id)
) PARTITION BY LIST (project_id);

-- Unique index enabling ON CONFLICT (project_id, source_id) upserts.
-- Must include partition key for partitioned table uniqueness.
CREATE UNIQUE INDEX IF NOT EXISTS idx_search_entities_upsert_key
ON search_entities (project_id, source_id);

-- GIN indexes propagate automatically to existing and future partitions.
CREATE INDEX IF NOT EXISTS idx_search_entities_search_text
ON search_entities USING GIN (search_text);

CREATE INDEX IF NOT EXISTS idx_search_entities_metadata
ON search_entities USING GIN (metadata jsonb_path_ops);
