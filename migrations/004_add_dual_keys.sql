-- Rename existing single key column to secret_key_hash
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'projects' AND column_name = 'api_key_hash'
  ) THEN
    ALTER TABLE projects RENAME COLUMN api_key_hash TO secret_key_hash;
  END IF;
END $$;

-- Add published key hash (nullable — existing projects get one via rotate script)
ALTER TABLE projects ADD COLUMN IF NOT EXISTS published_key_hash TEXT UNIQUE;

-- Add domain restriction list (empty array = allow all origins, dev-friendly default)
ALTER TABLE projects ADD COLUMN IF NOT EXISTS allowed_domains TEXT[] NOT NULL DEFAULT '{}';

-- Rebuild indexes for renamed column
DROP INDEX IF EXISTS projects_api_key_hash_idx;
CREATE UNIQUE INDEX IF NOT EXISTS projects_secret_key_hash_idx ON projects(secret_key_hash);
CREATE UNIQUE INDEX IF NOT EXISTS projects_published_key_hash_idx ON projects(published_key_hash)
  WHERE published_key_hash IS NOT NULL;
