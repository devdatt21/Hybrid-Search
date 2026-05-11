CREATE TABLE IF NOT EXISTS search_suggestions (
    id         UUID        NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
    project_id TEXT        NOT NULL,
    suggestion TEXT        NOT NULL,
    weight     INTEGER     NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (project_id, suggestion)
);

CREATE INDEX IF NOT EXISTS idx_search_suggestions_prefix
ON search_suggestions USING GIN (suggestion gin_trgm_ops);

CREATE INDEX IF NOT EXISTS idx_search_suggestions_project
ON search_suggestions (project_id, weight DESC);
