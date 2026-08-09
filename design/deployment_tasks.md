# Deployment tasks

Taking a clean machine to a running Redworks instance behind TLS.

Everything here has been run, apart from the two steps that need a real domain
and real provider credentials — those are marked.

---

## 1. Prerequisites

| Need | Why |
|---|---|
| Docker with Compose v2 | The whole stack ships as containers |
| A DNS `A`/`AAAA` record pointing at the host | Caddy needs it to obtain a certificate |
| Ports 80 and 443 reachable | Let's Encrypt validates over HTTP |
| An SMTP provider | Password reset is unusable without it — see §6 |

Nothing else is installed on the host: no Python, Node, Postgres or nginx.

```bash
git clone https://github.com/kevinmcaleer/redworks.git
cd redworks
```

## 2. Configuration

```bash
cp .env.example .env
```

`.env` is gitignored and read by `docker compose`. The minimum to set:

| Variable | Notes |
|---|---|
| `DATABASE_PASSWORD` | Compose refuses to start without it |
| `SECRET_KEY` | Signs access tokens. **Changing it signs everyone out.** |
| `PUBLIC_URL` | e.g. `https://redworks.example.com` — used for CORS and for the links in emails |
| `SITE_ADDRESS` | The hostname Caddy serves. Set it and TLS is automatic; leave it `:80` for plain HTTP |
| `COOKIE_SECURE` | **`true` in production.** `false` only for local HTTP, where Secure cookies would never be sent |

Generate a key rather than inventing one:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(48))"
```

> **`COOKIE_SECURE=false` on a deployed instance sends session cookies over
> plain HTTP.** It exists so local development works; it is not a fallback for
> "TLS is not working yet".

## 3. Bring it up

```bash
docker compose up -d --build
docker compose ps          # all services should reach (healthy)
```

`db` and `backend` have healthchecks, and `backend` waits for `db` to pass its
own before starting, so a slow first database init does not produce a crash
loop.

## 4. Migrations

Deliberately **not** run automatically on container start: an image that
migrates on boot races itself the moment it is scaled past one replica.

```bash
docker compose exec backend alembic upgrade head
```

This creates all sixteen tables and seeds the placeholder organization and
system user. **The first person to register claims that placeholder** —
inheriting anything created before authentication existed, becoming an
administrator of the seeded organization, and deleting the system user. So
register your own account first.

`gen_random_uuid()` is built into PostgreSQL 13+, so `pgcrypto` is **not**
required. Older servers need `CREATE EXTENSION pgcrypto;` first.

## 5. First account

Open `PUBLIC_URL`, choose **Create an account**, then confirm the address
(see §6). Everyone after you gets their own organization unless you invite
them — invited users join yours instead, with the role you chose.

## 6. Email — required, not optional

Without SMTP the app still runs: messages are **logged at WARNING** with their
links, so verification works if you read the logs. But **a locked-out user
cannot reset their own password**, because the link only ever reaches the log.
That is the point at which SMTP stops being optional.

Any transactional provider works (Resend, Postmark, Mailgun, SES, Brevo):

```bash
SMTP_HOST=smtp.resend.com
SMTP_USER=resend
SMTP_PASSWORD=re_your_api_key
SMTP_FROM=Redworks <no-reply@yourdomain.com>
SMTP_USE_TLS=true
```

Then remove the `mailpit` service from `docker-compose.yml`, or leave it —
it is only used when `SMTP_HOST` points at it.

**Not verified here:** delivery to real inboxes. Add the provider's SPF and
DKIM DNS records or mail will send and land in spam.

For local development the compose stack includes Mailpit, with an inbox at
`http://localhost:8025`. A Homebrew Mailpit uses the same port, so run one or
the other, or set `MAILPIT_PORT`.

## 7. TLS

Set `SITE_ADDRESS` to the hostname and restart the proxy:

```bash
SITE_ADDRESS=redworks.example.com
docker compose up -d proxy
```

Caddy obtains and renews a Let's Encrypt certificate on its own — that is most
of why it fronts the stack rather than nginx. Certificates persist in the
`caddy_data` volume, so a restart does not re-request them and burn rate limit.

Then set `COOKIE_SECURE=true` and `PUBLIC_URL=https://…` and restart the
backend.

**Not verified here:** certificate issuance, which needs a real domain.

## 8. OAuth (optional)

Google and Microsoft sign-in stay hidden until configured. Both need a
redirect URI registered with the provider, exactly matching:

```
https://redworks.example.com/api/auth/oauth/google/callback
https://redworks.example.com/api/auth/oauth/microsoft/callback
```

Then set `OAUTH_GOOGLE_CLIENT_ID` / `_SECRET` and the Microsoft pair.

**Not verified here:** the round trip against a live provider.

## 9. Backups

```bash
./deploy/backup.sh              # -> ./backups/redworks-<timestamp>.dump
./deploy/restore.sh <dump>      # DESTRUCTIVE; asks for confirmation
```

`backup.sh` writes a custom-format dump, **verifies it is readable by
`pg_restore` before keeping it** — a dump that cannot be listed is not a
backup — and prunes to the last 14. `restore.sh` stops the backend first, so
nothing serves half-restored data.

Verified: a full wipe of every table, then a restore, brought back all users,
memberships, roles and invitations.

Schedule it, and copy the dumps somewhere else — a backup on the same disk as
the database protects against mistakes, not against losing the machine:

```cron
17 3 * * * cd /srv/redworks && ./deploy/backup.sh >> /var/log/redworks-backup.log 2>&1
```

### Attachments are not in the dump

From Roadmap 10 (#30) uploaded files live on the `attachments_data` volume, and
the database holds **only the row describing each one**. A database-only backup
therefore restores a documentation set whose files are all missing, which is
worse than obvious — the rows are there, so nothing looks broken until someone
clicks one.

Back the volume up alongside the dump:

```bash
docker run --rm -v redworks_attachments_data:/data -v "$PWD/backups":/backup \
  alpine tar czf /backup/attachments-$(date +%Y%m%d).tar.gz -C /data .
```

Restore is the same in reverse, with the backend stopped. Sizing: the default
quota is 512MB per organisation (`ATTACHMENTS_QUOTA_MB`), and 25MB per file
(`ATTACHMENTS_MAX_FILE_MB`), so the volume's worst case is the quota times the
number of organisations.

### Clearing what nothing points at

Rows whose element has been deleted, and files no row points at, are cleared by
a job rather than as a side effect of editing — hooking every element delete
would put file IO inside every canvas save:

```bash
docker compose exec backend python -m app.cli sweep-attachments --dry-run
docker compose exec backend python -m app.cli sweep-attachments
```

Run the dry run first: it says how much would go, which is how you find out
whether the answer is "three files" or "everything" before it happens. Monthly
is plenty.

## 10. Upgrades

```bash
git pull
docker compose up -d --build
docker compose exec backend alembic upgrade head
```

Take a backup first when the release includes a migration. Every migration so
far has a tested `downgrade`, but restoring a dump is the faster way back.

No release so far needs a step beyond those three, but a few are worth knowing
about. Roadmap 16 adds a WebSocket at `/api/ws`: Caddy's `reverse_proxy`
passes WebSocket upgrades through without configuration, but the realtime hub
is in-process — run one backend replica, or put Redis pub/sub behind the Hub
interface before scaling out. Migration 012 (snapshots, publishing, revision events) is purely
additive — but it changes behaviour for the viewer role: viewers stop seeing
anything until an editor publishes a snapshot, so publish the blueprints
viewers rely on as part of rolling it out. Migration 011 adds the glossary and
hidden-properties tables and then
backfills: it reads every existing text property value and participant into
`glossary_values` and links the rows that created each term. It is additive and
transactional, but the backfill's cost scales with `element_property_values`,
so on a large instance expect it to take seconds rather than milliseconds; its
`downgrade` drops the glossary (answers keep their text either way). Migration
010 adds three tables and seeds the property definitions; it is additive and
safe to run while the app is up, though the seed means a downgrade past it
discards any custom property values. Migration 009 drops and recreates the
foreign key on `nodes.linked_map_id`, which locks `nodes` for the moment that
takes. On a map-sized table that is milliseconds, but it is a write lock, so
run it in the same quiet window as the rest of the deploy rather than against
a busy instance.

## Release checklist extras

- **BPMN external-tool check** (Roadmap 18): after a release touching the
  BPMN exporter, export a real blueprint and open the `.bpmn` file in
  [bpmn.io](https://demo.bpmn.io) or Camunda Modeler — shapes, lanes and flow
  should render; Redworks extensions are ignored by design. Record the check
  in the release notes.

## Operating notes

**Logs** — `docker compose logs -f backend`.

**Health** — `GET /health` returns `{"status":"healthy"}`; the backend
container's healthcheck uses it, so `docker compose ps` reflects the app
actually serving rather than the process merely existing.

**Sessions** — signing out revokes server-side, so `SECRET_KEY` need not be
rotated to eject someone. Rotating it signs out *everyone*.

**Rows that grow without bound** — `sessions`, `email_tokens` and
`auth_attempts` accumulate. Only recent `auth_attempts` matter, and expired
tokens and sessions never become useful again. There is no cleanup job yet;
it wants a scheduler, which Roadmap 15 (#35) also needs.

**Deactivating someone** — Organization → Deactivate. It stops them signing in
immediately and their next request fails, without deleting their work.

## Known limitations

- **A user belongs to one organization.** Accepting a second invitation adds
  the membership, but every request resolves to their earliest one; there is
  no switcher until Roadmap 14 (#34). Someone who registers *from* an
  invitation gets no personal organization, so that common path is fine.
- **No horizontal scaling story.** One backend replica is assumed. Sessions
  are in the database so more would work, but migrations-on-deploy and
  Caddy's certificate storage would need thought first.
