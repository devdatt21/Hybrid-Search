# Query Intent Schema

This document defines the structured output we want from an LLM query-understanding layer.

The goal is:

- accept natural language from the user
- convert it into strict JSON intent
- validate that JSON in the backend
- build safe SQL and search logic from validated fields

The LLM must never return raw SQL. It should only return structured intent.

## Why This Exists

Natural-language queries can contain:

- a main search concept
- filters
- exclusions
- price ranges
- sorting preferences
- pagination hints
- soft preferences

Example:

```txt
I want a red umbrella around 4000 to 5000, not kids size, cheapest first
```

Desired structured intent:

```json
{
  "query": "umbrella",
  "filters": {
    "color": "red",
    "price_min": 4000,
    "price_max": 5000
  },
  "exclude_filters": {
    "size": ["kids"]
  },
  "sort": {
    "field": "price",
    "direction": "asc"
  },
  "limit": 10
}
```

## Design Rules

- The LLM returns JSON only.
- The LLM never invents SQL.
- The backend validates every field.
- Unknown fields are rejected or dropped.
- Only allow whitelisted filter keys.
- Sorting must use whitelisted fields and directions.
- Tenant identity still comes from API key auth, never from model output.

## Top-Level Schema

This is the target shape.

```json
{
  "query": "string",
  "filters": {},
  "exclude_filters": {},
  "sort": {
    "field": "relevance",
    "direction": "desc"
  },
  "limit": 10,
  "offset": 0,
  "must_have": [],
  "should_have": [],
  "original_query": "string",
  "confidence": 0.0,
  "notes": []
}
```

## Field Definitions

### `query`

Type:

- `string`

Meaning:

- the cleaned search text that should go into keyword, fuzzy, and semantic search

Examples:

- `"umbrella"`
- `"wireless marine headset"`
- `"autopilot"`

Rules:

- required
- may be empty only if the request is purely filter-driven and we explicitly allow that later

### `filters`

Type:

- `object`

Meaning:

- hard constraints that records must satisfy

Examples:

```json
{
  "brand": "NavCore",
  "color": "red",
  "category": "navigation",
  "price_min": 10000,
  "price_max": 50000
}
```

Rules:

- only whitelisted keys allowed
- values must match expected types

### `exclude_filters`

Type:

- `object`

Meaning:

- hard exclusions that records must not satisfy

Examples:

```json
{
  "category": ["kids"],
  "title_contains": ["headset", "headphones"]
}
```

Rules:

- initially support only a small whitelist
- array values are preferred for exclusions

### `sort`

Type:

- `object`

Shape:

```json
{
  "field": "relevance",
  "direction": "desc"
}
```

Allowed fields initially:

- `relevance`
- `price`
- `created_at`

Allowed directions:

- `asc`
- `desc`

Examples:

- cheapest first:

```json
{
  "field": "price",
  "direction": "asc"
}
```

- newest first:

```json
{
  "field": "created_at",
  "direction": "desc"
}
```

- default search ranking:

```json
{
  "field": "relevance",
  "direction": "desc"
}
```

### `limit`

Type:

- `number`

Meaning:

- maximum number of results requested

Rules:

- optional
- backend clamps to safe max

### `offset`

Type:

- `number`

Meaning:

- pagination offset

Rules:

- optional
- backend clamps to safe range

### `must_have`

Type:

- `string[]`

Meaning:

- phrases or tokens the model believes are mandatory intent cues

Examples:

```json
["red", "umbrella"]
```

Initial plan:

- mainly for debugging and future ranking logic
- not required for initial release

### `should_have`

Type:

- `string[]`

Meaning:

- desirable but not mandatory preferences

Examples:

```json
["lightweight", "foldable"]
```

Initial plan:

- reserved for boosting later

### `original_query`

Type:

- `string`

Meaning:

- the original user text before parsing

Purpose:

- debugging
- analytics
- replay

### `confidence`

Type:

- `number`

Meaning:

- parser confidence from `0` to `1`

Rules:

- optional
- good for observability, not authorization

### `notes`

Type:

- `string[]`

Meaning:

- optional reasoning summary or ambiguity markers

Examples:

- `"Interpreted 'around 5000' as price range 4500 to 5500."`
- `"Could not confidently infer brand."`

Use:

- debugging only
- never shown to end users by default

## Whitelisted Filter Keys

The backend should maintain a whitelist. The LLM is allowed to output only from this set.

Initial recommended filter keys:

- `brand`
- `category`
- `color`
- `price_min`
- `price_max`
- `currency`
- `is_active`

Useful later:

- `size`
- `material`
- `availability`
- `rating_min`
- `rating_max`

## Whitelisted Exclusion Keys

Initial recommended exclusions:

- `brand`
- `category`
- `title_contains`
- `tags`

Example:

```json
{
  "exclude_filters": {
    "title_contains": ["headset"]
  }
}
```

## Supported Natural-Language Intents

The LLM parser should eventually understand these categories.

### 1. Basic Product Intent

Input:

```txt
wireless marine headset
```

Output:

```json
{
  "query": "wireless marine headset",
  "filters": {},
  "exclude_filters": {},
  "sort": {
    "field": "relevance",
    "direction": "desc"
  }
}
```

### 2. Price Ceiling

Input:

```txt
autopilot under 60000
```

Output:

```json
{
  "query": "autopilot",
  "filters": {
    "price_max": 60000
  },
  "exclude_filters": {},
  "sort": {
    "field": "relevance",
    "direction": "desc"
  }
}
```

### 3. Price Range

Input:

```txt
marine radio between 10000 and 20000
```

Output:

```json
{
  "query": "marine radio",
  "filters": {
    "price_min": 10000,
    "price_max": 20000
  }
}
```

### 4. Attribute + Price

Input:

```txt
red umbrella around 4000 to 5000
```

Output:

```json
{
  "query": "umbrella",
  "filters": {
    "color": "red",
    "price_min": 4000,
    "price_max": 5000
  }
}
```

### 5. Exclusion

Input:

```txt
show marine audio but not headset
```

Output:

```json
{
  "query": "marine audio",
  "filters": {},
  "exclude_filters": {
    "title_contains": ["headset"]
  }
}
```

### 6. Sort Preference

Input:

```txt
cheapest marine speaker
```

Output:

```json
{
  "query": "marine speaker",
  "filters": {},
  "sort": {
    "field": "price",
    "direction": "asc"
  }
}
```

## Backend Validation Rules

The backend must validate LLM output before using it.

### Required checks

- `query` must be a string
- `filters` must be an object
- `exclude_filters` must be an object
- `sort.field` must be whitelisted
- `sort.direction` must be `asc` or `desc`
- numeric filters must be real numbers
- `price_min <= price_max`
- arrays must contain strings only
- unknown keys should be rejected or dropped

### Security rules

- ignore any `project_id` if the model outputs one
- ignore any SQL-like content
- never interpolate model strings directly into SQL
- always compile validated intent into parameterized SQL

## SQL Mapping Strategy

The LLM schema should map to backend logic like this:

### Search text

`query`

- goes into keyword search
- goes into fuzzy search
- goes into semantic embedding generation

### Hard filters

`filters`

- map to metadata predicates or first-class columns

Examples:

- `price_min`
  maps to `>=`
- `price_max`
  maps to `<=`
- `brand`
  maps to equality
- `category`
  maps to equality

### Exclusions

`exclude_filters`

- map to `NOT` predicates

### Sorting

`sort.field = relevance`

- keep RRF ordering

`sort.field = price`

- order by price after filtering

Important note:

- if sort is not `relevance`, we still need to decide whether retrieval happens by relevance first and sorting happens after candidate generation, or whether sorting is pushed fully into SQL
- for now, relevance should remain default

## Recommended Implementation Order

### Phase 1

- keep the existing rule-based parser
- support:
  - price min/max
  - price ranges
  - brand
  - category

### Phase 2

- add exclusion parsing
- add sort parsing
- add more metadata fields

### Phase 3

- call an LLM only when rule-based parsing is insufficient
- ask it to output this exact schema
- validate strictly before use

### Phase 4

- log parser output for quality review
- measure parse accuracy
- add ambiguity handling

## Suggested Prompt Contract for the LLM

When we later introduce an LLM parser, the prompt should say:

- return JSON only
- use the exact schema
- do not generate SQL
- do not infer unsupported fields
- prefer empty objects over guessed values
- if uncertain, keep the text in `query` and leave filters empty

## Minimal Initial JSON Contract

If we want to keep the first LLM version very small, use this subset:

```json
{
  "query": "string",
  "filters": {
    "price_min": 0,
    "price_max": 0,
    "brand": "string",
    "category": "string"
  },
  "exclude_filters": {},
  "sort": {
    "field": "relevance",
    "direction": "desc"
  }
}
```

This smaller contract is enough to start safely.

## Current Recommendation

For this codebase, the best path is:

1. keep using the rule-based parser for obvious patterns
2. adopt this schema as the target contract
3. introduce an LLM parser later as a second-stage fallback
4. never let the model write SQL directly

This gives us a clear upgrade path without losing safety or maintainability.
