# AI Search Engine Implementation Guide

This document is our shared implementation guide for building the AI search engine. It turns the current research into a practical blueprint so we can move from architecture to code without losing context.

## Goal

Build a multi-tenant AI search engine where each client project:

- syncs catalog data from a feed instead of direct database access
- stores searchable records in a project-specific Postgres partition
- supports both keyword and semantic retrieval
- fuses both result sets with Reciprocal Rank Fusion (RRF)
- returns only source IDs so the client can fetch full records from their own database

## Core Product Assumptions

- Clients do not give us direct database access.
- Clients provide a feed URL or upload a file in `JSON`, `XML`, or `CSV`.
- Each client gets exactly one logical project.
- Each project gets exactly one partition for search entities.
- The client authenticates using an API key.
- The project identity is derived from the API key, never trusted from the request body.
- Search returns IDs and lightweight metadata, not full source-of-truth records.

## What We Know Is Correct

- Partitioning per project is the right isolation model.
- A `projects` table should exist and issue API keys for usage tracking and tenancy.
- Feed-based ingestion is the right production model.
- Query execution must be restricted to the authenticated project.
- Search input splits into two retrieval branches:
  - keyword search
  - semantic search
- Returning only IDs is the better integration pattern.

## Architecture Corrections We Must Keep In Mind

### 1. Keyword Search Does Not Use Embeddings

Keyword search is standard Postgres full-text search:

- input query stays as text
- `plainto_tsquery('english', query)` produces a `tsquery`
- it matches against a precomputed `tsvector`
- ranking is done with `ts_rank_cd()`
- a `GIN` index accelerates lookup

There is no embedding model call in the keyword branch.

### 2. Semantic Search Uses Embeddings

Semantic search is separate:

- input query is converted to an embedding vector
- stored document embeddings are compared with cosine distance
- `pgvector` handles vector storage and similarity operations
- an `HNSW` index accelerates nearest-neighbor retrieval

### 3. We Are Not Scanning the Whole Table

The system should rely on:

- partition pruning
- `GIN` indexes for keyword search
- `HNSW` indexes for semantic search

That means search should not sequentially scan the entire dataset under normal operation.

### 4. One Partition Per Project

We should not create multiple partitions per project. The intended model is:

- one project
- one search partition
- one isolated HNSW/GIN index set for that project

Suggested naming style:

- `search_entities_ec_imtra`
- `search_events_ec_imtra`

### 5. Project ID Comes From Authentication

The client request body should not contain trusted tenant identity.

Correct flow:

- client sends `X-API-Key`
- middleware validates the key
- middleware resolves `project_id`
- request context is populated with that `project_id`
- database session gets `SET app.current_project_id = ...`

### 6. Search Requests Need More Than Query Text

A realistic search request also carries:

- `query`
- `filters`
- `limit`
- `offset` or cursor pagination
- optional `session_id`

### 7. Fusion Must Use RRF

We cannot directly add BM25-like scores and cosine similarity scores. They are not comparable.

Use Reciprocal Rank Fusion:

`score(d) = Σ 1 / (k + rank(d))`

Recommended starting constant:

- `k = 60`

### 8. Ingestion Embeddings Are Async

For feed ingestion:

- API or scheduler should enqueue work
- embedding generation should happen in a worker
- upsert should happen after embedding generation

For search-time query embedding:

- embedding is synchronous because the vector is needed immediately

## End-to-End System Flow

## 1. Project Initialization

When a new client project is provisioned:

1. Insert a row into `projects`.
2. Generate and store an API key or its hash.
3. Create a project partition such as `search_entities_ec_imtra`.
4. Create indexes on that partition:
   - `GIN` index for `tsvector`
   - `HNSW` index for `embedding`
5. Store feed configuration in `feed_configs`.
6. Store field mapping rules in `ingestion_mappings`.

## 2. Feed Sync Lifecycle

Scheduled flow:

1. Scheduler checks which feeds are due.
2. Fetch feed from URL or read uploaded file.
3. Compute checksum and skip if unchanged.
4. Stream records through the parser.
5. Map client fields into our universal schema.
6. Sanitize and normalize text fields.
7. Batch records and enqueue jobs.
8. Worker generates embeddings.
9. Worker L2-normalizes embeddings.
10. Worker bulk upserts into the project partition.
11. Mark stale or missing records inactive if needed.
12. Run `ANALYZE` after significant updates.

## 3. Search Lifecycle

Search flow:

1. Client calls `POST /search` with `X-API-Key`.
2. Middleware authenticates and resolves `project_id`.
3. Middleware sets project context for application and database session.
4. Request is split into:
   - keyword branch using full-text search
   - semantic branch using embeddings
5. Both branches apply the same project and metadata filters.
6. Results are fused with RRF.
7. API returns top `source_id` values and lightweight search metadata.
8. Search analytics are written asynchronously after response.

## Recommended Request Shape

```json
{
  "query": "wireless headphones",
  "filters": {
    "price_max": 15000,
    "brand": "Sony"
  },
  "limit": 10,
  "offset": 0,
  "session_id": "optional-session-id"
}
```

## Data Model We Should Implement

These are the main entities we should plan around.

### `projects`

Purpose:

- tenant registry
- API key ownership
- project lifecycle management

Suggested fields:

- `id`
- `project_id`
- `name`
- `api_key_hash`
- `status`
- `created_at`
- `updated_at`

### `feed_configs`

Purpose:

- feed source and schedule definition

Suggested fields:

- `id`
- `project_id`
- `feed_url`
- `format`
- `schedule`
- `is_active`
- `last_run_at`
- `last_success_at`
- `last_checksum`
- `created_at`
- `updated_at`

### `ingestion_mappings`

Purpose:

- map client-specific feed fields to our universal schema

Suggested fields:

- `id`
- `project_id`
- `source_field`
- `target_field`
- `transform_rule`
- `created_at`
- `updated_at`

### Parent Search Table

Parent table should be partitioned by `project_id`.

Suggested parent: `search_entities`

Suggested shared columns:

- `project_id`
- `source_id`
- `title`
- `body`
- `search_text`
- `embedding`
- `metadata`
- `is_active`
- `checksum`
- `updated_at`
- `created_at`

Important notes:

- `search_text` should be a generated `tsvector` column
- `embedding` should be `vector(1536)` if we start with OpenAI embeddings
- per-project partitions inherit the logical structure but maintain isolated indexes

### Search Events

Suggested table: `search_events`

Purpose:

- analytics
- debugging
- relevance evaluation later

Suggested fields:

- `id`
- `project_id`
- `query`
- `filters`
- `result_count`
- `latency_ms`
- `top_result_ids`
- `created_at`
- `session_id`

## Retrieval Design

## Keyword Retrieval

Use Postgres full-text search with:

- `to_tsvector()`
- `plainto_tsquery()`
- `ts_rank_cd()`
- `GIN`

This branch is responsible for:

- exact tokens
- spelling-adjacent lexical matches
- attribute-heavy matches
- brand/model lookups

## Semantic Retrieval

Use embeddings with:

- embedding model output dimension aligned to the DB column
- cosine similarity
- `pgvector`
- `HNSW`

This branch is responsible for:

- intent matches
- paraphrases
- natural language queries
- conceptually similar products or records

## Fusion Strategy

Use Reciprocal Rank Fusion as the default hybrid strategy.

Why:

- robust across score scales
- simple to implement
- widely proven in hybrid retrieval systems

Starting formula:

```txt
rrf_score = 1 / (60 + keyword_rank) + 1 / (60 + semantic_rank)
```

## Isolation Model

We should implement three layers of tenant isolation.

### 1. Physical Isolation

- one partition per project
- separate indexes per partition

### 2. Logical Isolation with RLS

Example concept:

```sql
USING (project_id = current_setting('app.current_project_id'))
```

### 3. Role-Based Isolation

- dedicated database roles
- explicit grants on the intended partitions
- defense in depth if application code is wrong

## Ingestion Design

## Supported Inputs

- feed URL
- uploaded file
- `JSON`
- `XML`
- `CSV`

## Processing Principles

- stream large feeds, never load everything into memory
- checksum feeds before expensive work
- support full feeds and later delta feeds
- prefer soft delete or inactive marking over hard delete initially
- batch work for embeddings and upserts

## Worker Pipeline

For each batch:

1. sanitize text
2. strip HTML
3. truncate oversized content
4. build canonical searchable text
5. generate embeddings
6. L2-normalize vectors
7. upsert into the project partition

## Recommended Tech Stack

### API Layer

- `Fastify`
- `node-postgres (pg)`

### Database

- `Postgres`
- `pgvector`
- optional: `pg_bm25` / ParadeDB later

### Queue and Scheduling

- `BullMQ`
- `Redis` or `Upstash Redis`
- `node-cron` only if we do not use BullMQ repeatable jobs

### Feed Parsing

- `fast-xml-parser`
- `csv-parse`

### Embeddings

Primary hosted option:

- `openai`

Local or on-prem options to evaluate later:

- `@xenova/transformers`
- `Ollama`

### Storage and Infra

- `Supabase` for managed Postgres early on
- `MinIO` or `S3` for raw feed storage and replay

### Observability

- `prom-client`
- `Prometheus`
- `Grafana`
- `OpenTelemetry`

## Must-Study Topics

These are the knowledge areas we should actively learn while building.

### 1. `pgvector` and HNSW

We need to understand:

- extension installation
- `vector(1536)` column design
- cosine similarity queries
- `HNSW` index creation
- tuning `m`, `ef_construction`, and `ef_search`
- `HNSW` vs `IVFFlat`

### 2. Postgres Full-Text Search

We need to understand:

- `tsvector`
- `tsquery`
- `to_tsvector()`
- `plainto_tsquery()`
- `ts_rank_cd()`
- generated stored columns
- `GIN` indexing

### 3. Postgres Partitioning

We need to understand:

- `PARTITION BY LIST (project_id)`
- child partition creation
- partition pruning
- per-partition index strategy
- project provisioning automation

### 4. Row Level Security

We need to understand:

- enabling RLS
- policies with `USING`
- `current_setting()`
- transaction/session-level context injection
- DB role grants

### 5. Embeddings

We need to understand:

- how embeddings represent text semantically
- dimension consistency
- latency and cost tradeoffs
- L2 normalization
- cosine similarity behavior

### 6. Reciprocal Rank Fusion

We need to understand:

- the rank-based formula
- why raw score merging fails
- why `k = 60` is a good default

### 7. Async Processing and Queues

We need to understand:

- producer/consumer flow
- retries
- dead letter handling
- concurrency and rate limiting
- failure recovery

### 8. Feed Ingestion Patterns

We need to understand:

- full vs delta feeds
- checksums
- incremental updates
- replay and auditability
- large-file streaming patterns

## Phased Build Plan

This is the order we should follow unless we discover a strong reason to change it.

## Phase 1: Foundation

Build:

- Fastify project structure
- environment config
- database connection layer
- health endpoint
- basic plugin structure

Success means:

- app boots cleanly
- config is validated
- DB connectivity works

## Phase 2: Project and Auth Model

Build:

- `projects` table
- API key generation and hashing
- auth middleware
- request context with resolved `project_id`

Success means:

- authenticated requests resolve the correct project
- unauthenticated requests are rejected

## Phase 3: Database Search Schema

Build:

- parent partitioned search table
- project provisioning flow
- per-project partitions
- GIN and HNSW indexes
- RLS groundwork

Success means:

- a new project can be provisioned end to end
- partition creation is automatic

## Phase 4: Ingestion Control Plane

Build:

- `feed_configs`
- `ingestion_mappings`
- feed registration endpoints
- validation rules

Success means:

- a client feed can be configured and stored

## Phase 5: Feed Processing Pipeline

Build:

- scheduler
- fetcher
- checksum logic
- streaming parsers
- schema mapper
- enqueue batching

Success means:

- a real feed can be read and converted into normalized records

## Phase 6: Embedding Worker

Build:

- BullMQ queue
- embedding worker
- vector normalization
- partition upsert logic

Success means:

- queued batches become searchable rows in Postgres

## Phase 7: Hybrid Search API

Build:

- `POST /search`
- keyword branch
- semantic branch
- RRF fusion
- filter support
- pagination support

Success means:

- authenticated project returns high-quality ranked IDs

## Phase 8: Analytics and Operations

Build:

- async search event logging
- metrics
- tracing
- ingestion dashboards
- failure visibility

Success means:

- we can observe reliability, latency, and quality

## Immediate Implementation Checklist

These are the next practical tasks for us.

- define folder structure for Fastify modules
- add config management for environment variables
- choose DB approach for stage one:
  - local Postgres
  - Supabase
- add migration tooling
- create initial schema migrations for:
  - `projects`
  - `feed_configs`
  - `ingestion_mappings`
- add API key auth middleware
- define project provisioning service
- design universal ingestion schema

## Open Questions We Still Need to Decide

- Should stage one use hosted embeddings or local embeddings?
- Should stage one use Supabase or self-managed Postgres?
- Do we want BullMQ repeatable jobs or a separate cron scheduler?
- What fields belong in the universal schema for products vs generic search records?
- Do we store all metadata in `jsonb`, or split high-value filters into first-class columns?
- What is our initial deletion strategy:
  - soft delete
  - inactive flag
  - hard delete only on retention jobs

## Working Rules for This Project

As we implement, we should keep these rules stable:

- never trust `project_id` from the client body
- keep one partition per project
- treat keyword and semantic retrieval as separate systems
- use RRF for hybrid ranking
- keep ingestion async
- return source IDs, not full business records
- optimize for streaming and batch processing
- design for tenant isolation first, not as a later patch

## Current Default Direction

Unless we deliberately change course, our default implementation path is:

- `Fastify` for the API
- `Postgres + pgvector` for storage and retrieval
- `BullMQ` for async ingestion work
- hosted embeddings first for speed of development
- project-partitioned hybrid retrieval with RRF

## How We Should Use This Guide

We should treat this file as:

- the shared architecture reference
- the checklist for implementation order
- the place to update decisions when the design changes

When we make meaningful architectural decisions, update this file first so implementation stays aligned.
