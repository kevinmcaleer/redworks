# 011 — Glossary, custom properties, per-org property visibility

Roadmap 11 (#31). The vocabulary layer: every text answer becomes a glossary
term in a category named after its property, the type-ahead offers those terms
back, and an organisation can shape the questions themselves — add its own
Text/Number properties, hide predefined ones it never asks.

## New tables

| Table | Holds |
|---|---|
| `glossary_values` | One term per (organisation, category, value), case-insensitively unique. Category is the property key it was said in |
| `hidden_properties` | An organisation's decision not to ask one predefined question |

## New columns

| Table | Column | Why |
|---|---|---|
| `property_definitions` | `color` | A swatch for the property's values; custom definitions only |
| `property_definitions` | `enumerated` | Values restricted to the glossary-defined set for the key |
| `element_property_values` | `glossary_value_id` | Which term an answer is. ON DELETE SET NULL — removing a term retracts the vocabulary, not the answer |

## Changed constraints

`property_definitions.key` was globally unique; it becomes unique per owner via
two partial indexes — one on `(key)` where `organization_id IS NULL`, one on
`(organization_id, key)` otherwise. A plain unique on `(organization_id, key)`
would treat the predefined set's NULLs as distinct and let it carry duplicates.

## Why hiding is a table, not a flag

The predefined definitions are shared rows — every organisation reads the same
"Suppliers". A `hidden` column there would hide it for everyone at once, so
hiding is a per-organisation row instead. The values an element already gave
survive hiding; unhide and they are still there. (`app/services/properties.py`
filters hidden definitions out of both reads and writes.)

## Why the glossary category is a string, not a foreign key

Deleting a custom property cascades its definition and values away. Its
vocabulary — what people actually called things — is still knowledge, and a
category string keeps it readable in the glossary after the property is gone.

## What is captured, and what is not

Text and text-list answers are captured (and participants, wherever they are
typed — the Details dialog, the discovery outline, the diagram's lanes).
Numbers, durations and dates are never captured: they are measurements, not
vocabulary, and a glossary entry "42" would be noise in every suggestion list.
Enumerated properties are the inverse: nothing is captured on write; the value
must already be a term in the category, or the write is refused with 422
*before* the old answer is deleted.

## The backfill

Everything already documented is vocabulary too, so the migration reads every
existing text property value — resolving each polymorphic target through its
map to find the organisation — plus every `nodes.participant`, inserts the
distinct set as `when_used` terms (first casing wins, `min(value)` per
lower-cased group for determinism), and links `glossary_value_id` on the rows
that created each term. Documentation that predates the glossary would
otherwise make the type-ahead lie about what the organisation already says.

## Applying

```bash
cd backend
uv run alembic upgrade head   # 010 → 011
```

Applied to the development database (192.168.2.3:5433) on 2026-08-09. The
backfill found nothing to capture there (no text values or participants
existed); the test suite exercises capture, linking and the constraints against
a schema built from the models.
