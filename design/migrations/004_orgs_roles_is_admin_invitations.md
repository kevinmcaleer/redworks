# Migration 004: Organization roles, is_admin, invitations

Roadmap 04 (#24). Written after the fact — 004 shipped without its note, which
this corrects.

## Description

Replaces the ad-hoc role vocabulary 001 invented with the Blueworks-style
tiers, separates administering an organization from what you may do to its
content, and adds invitations.

## Tables created

### `invitations`
An outstanding offer to join an organization.

| Column | Notes |
|---|---|
| `organization_id` | CASCADE — an invitation to a deleted org is meaningless |
| `invited_by` | Who offered, for the email and the audit trail |
| `email` | The invitation is **bound to this address** |
| `role`, `is_admin` | What they get on accepting |
| `token_hash` | SHA-256 only, like the email tokens in 003 |
| `expires_at`, `accepted_at`, `revoked_at` | Single use, 7 days |

Indexed on `token_hash` (unique) for redemption, and on
`(organization_id, email)` for the admin page's list.

## Columns added

- `organization_members.is_admin` — boolean, default false.

## Data migration

Role values are remapped. **Order matters**: `is_admin` is derived from the old
role, so it is set before the role itself is overwritten.

| Old | New role | is_admin |
|---|---|---|
| `owner` | `editor` | true |
| `admin` | `editor` | true |
| `member` | `editor` | false |
| anything else | `editor` | false |

`contributor` and `viewer` are new assignments only. Nobody is demoted by this
migration, because nobody had consented to a narrower role.

## Downgrade

Restores the old vocabulary as far as it can: an admin becomes `owner` again
and everyone else `member`. The `owner`/`admin` distinction was never recorded
separately, so it cannot be recovered.
