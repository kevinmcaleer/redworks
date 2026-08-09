# Migration 003 — auth: sessions, email tokens, attempts

**Revision:** `003` · **Revises:** `002` · **Applied:** 2026-08-02
**Roadmap:** [#23](https://github.com/kevinmcaleer/redworks/issues/23) · closes
[#16](https://github.com/kevinmcaleer/redworks/issues/16)

## Why

Real authentication needs storage that migration 001 never anticipated.

### `sessions`

One row per signed-in session, holding the **SHA-256 hash** of a refresh token.

Sessions live in the database rather than in a stateless refresh JWT for one
reason: **so that signing out actually revokes access.** A stateless token
cannot be withdrawn before it expires, so "sign out" would clear a cookie the
attacker may already have copied and change nothing on the server. Because the
access token carries its session id, revoking the session also kills any access
token issued from it at the next request.

Only the hash is stored, so a database leak hands over nothing usable.

### `email_tokens`

Single-use verification and password-reset tokens, again stored only as hashes.
Verification and reset share a table because they share a lifecycle — issue,
email, redeem once, expire — and a `purpose` column keeps them from being
interchangeable: a verification link must not be redeemable as a password
reset.

Issuing a new token marks any outstanding one of the same purpose as used, so
an intercepted older email becomes worthless.

### `auth_attempts`

The brute-force record. In the database rather than in process memory so limits
survive a restart and hold across more than one uvicorn worker.

`created_at` is set per row by the application, **not** by the column default.
Postgres `now()` returns the *transaction's* start time, so two attempts inside
one transaction would share a timestamp and their order would be lost.

A single composite index `(kind, identifier, created_at)` serves the only query
this table has — "recent attempts of this kind for this identifier" — which
three separate single-column indexes would not.

### `users.email_verified_at` and `users.locked_until`

Null until the address is proven; an OAuth sign-in sets it immediately because
the provider has already done the proving. `locked_until` is written by the
brute-force guard and cleared by a successful login or a completed reset.

## Cascades

Both child tables are `ON DELETE CASCADE` on `user_id`. That is what lets
Roadmap 03 delete the placeholder system user seeded by migration 002 — once
the first real account claims its data — without orphaning rows.

## Reversibility

`downgrade()` drops the three tables and the two columns. Verified by a full
`downgrade 002` → `upgrade head` round trip against the development database,
after which `alembic check` reports no drift between the models and the schema.

## Follow-up

- Sessions and expired `email_tokens` accumulate. A periodic cleanup of rows
  past `expires_at` is worth adding once there is a scheduler (Roadmap 15's
  digest work needs one too).
- `auth_attempts` likewise grows without bound; only the last
  `LOGIN_ATTEMPT_WINDOW_MINUTES` matter, so anything older can be pruned.

## Applying

```bash
cd backend
./.venv/bin/alembic upgrade head
```
