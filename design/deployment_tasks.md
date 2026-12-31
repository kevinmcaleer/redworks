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

> **Reload any browser tab that was open across a frontend rebuild.** A tab
> keeps running the bundle it loaded, and the rebuild replaces the hashed
> chunk files that bundle lazily loads — the next lazy import 404s and the
> page goes blank. `index.html` is served no-cache, so a plain refresh gets
> the new build; nothing short of a refresh can.

## 4. Migrations

Run automatically: `backend/docker-entrypoint.sh` applies `alembic upgrade head`
before the server starts, on the first start and after every update. If a
migration fails the server does not start, and the reason is in
`docker compose logs backend`.

This assumes one backend replica. Two starting together would race.

The first start creates the tables and seeds the placeholder organization and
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
SMTP_PORT=587
SMTP_USER=resend
SMTP_PASSWORD=re_your_api_key
SMTP_FROM="Redworks <no-reply@yourdomain.com>"
SMTP_USE_TLS=true
```

Keep the quotes around `SMTP_FROM`: `backup.sh` reads `.env` as shell, where a
bare `<` is a redirect.

`docker-compose.prod.yml` leaves Mailpit out and refuses to start without these.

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

### Behind a Cloudflare Tunnel instead

A tunnel replaces this section rather than adding to it. `cloudflared` dials
*out* to Cloudflare and traffic comes back down that connection, so the host
needs no public address, no port forwarding and no inbound firewall rule — a
useful property on a home connection or behind CGNAT, where §7 cannot work at
all.

**Leave `SITE_ADDRESS` as `:80`.** TLS terminates at Cloudflare's edge, so
Caddy is serving plain http to the tunnel and does not need a certificate.
Given a hostname it would try to obtain one over a tunnel that carries no
inbound :80, fail, and burn ACME rate limit doing it. This is the one setting
people get wrong here, because §7 says the opposite.

1. In Zero Trust → Networks → Tunnels, create a tunnel. Copy the token from
   the install command it shows you — the long string after `--token`.

2. Add a public hostname to the tunnel, pointing at **`http://proxy:80`**.
   That is the compose service name, resolved on the compose network; Caddy
   still fronts the app at `/` and the API at `/api`, exactly as locally.

3. Put the token in `.env`, and set the public address:

   ```bash
   TUNNEL_TOKEN=eyJ…
   PUBLIC_URL=https://redworks.example.com
   COOKIE_SECURE=true
   SITE_ADDRESS=:80
   ```

   `COOKIE_SECURE=true` matters: browsers see https, and a session cookie
   without the flag would travel in the clear on any http request that slipped
   through.

4. Bring it up. On a node running the published images, follow "Automatic
   deploys" below, which starts the tunnel with everything else. When building
   from source, name the profile, or `cloudflared` does not start:

   ```bash
   docker compose --profile tunnel up -d
   ```

5. Check it. `docker compose logs cloudflared` should show four connections
   registered, and the dashboard should show the connector healthy. If the
   hostname 502s, the tunnel is up but the ingress is wrong — it is almost
   always `proxy:80` mistyped, or pointed at `backend:8000`, which serves the
   API but not the app.

`docker-compose.prod.yml` binds the proxy's host port to loopback, so it is
reachable for debugging on the node but not from the network.

Visitors' addresses come from Cloudflare's `Cf-Connecting-Ip` header, which
Caddy passes on as `X-Forwarded-For`. Without it every visitor would appear to
be the `cloudflared` container and share one sign-up and password-reset limit.

A bad token fails loudly rather than quietly: empty gives *"requires the ID or
name of the tunnel"* and a wrong one *"Provided Tunnel token is not valid"*,
both exiting 255 straight away. If `docker compose ps` shows cloudflared
restarting, read its logs before suspecting anything else in the stack.

**Not verified here:** an actual tunnel connection, which needs a Cloudflare
account and a real hostname. What has been checked is that the compose file
parses, that `cloudflared` appears only under its profile and plain
`docker compose up` is unchanged, and the two token failure modes above.

#### If you are managing the tunnel locally instead

The above is the dashboard-managed setup, where the hostname and its ingress
live in Cloudflare and the token is all this repository needs. The alternative
keeps that configuration in a file here, and is what `TUNNEL_ID` is for:
`cloudflared tunnel create` writes a credentials JSON, and the service becomes

```yaml
    command: tunnel --no-autoupdate --config /etc/cloudflared/config.yml run ${TUNNEL_ID}
    volumes:
      - ./deploy/cloudflared:/etc/cloudflared:ro
```

with a `config.yml` carrying `tunnel`, `credentials-file`, and an `ingress`
list ending in `- service: http_status:404`. Prefer the dashboard version
unless you want the ingress rules in version control: it is one secret instead
of a secret file plus a config file, and changing a hostname does not need a
redeploy.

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

## 10. Automatic deploys

```
merge to main -> ci.yml: tests pass, then images are built and pushed
              -> ghcr.io/kevinmcaleer/redworks-{backend,frontend}:main
              -> the node's Watchtower pulls them and restarts both containers
              -> the backend applies its migrations as it starts
```

This uses the one Watchtower each node already runs (ClusteredPi
`stacks/watchtower`). Only containers labelled
`com.centurylinklabs.watchtower.enable=true` are updated: `backend` and
`frontend`, never the database, Caddy or `cloudflared`.

### First time, on the node

1. **Wait for the first images.** They appear under GitHub > Packages after the
   first merge to main that includes the `Container images` job.

2. **Have Watchtower running and logged in to GHCR**, as described in the
   ClusteredPi `stacks/watchtower` README. The login is only needed while the
   packages are private.

3. **Write `.env`** beside the compose files. This is the whole of it:

   ```bash
   COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml

   PUBLIC_URL=https://redworks.example.com
   DATABASE_PASSWORD=…
   SECRET_KEY=…
   TUNNEL_TOKEN=eyJ…

   SMTP_HOST=smtp.resend.com
   SMTP_USER=resend
   SMTP_PASSWORD=re_…
   SMTP_FROM="Redworks <no-reply@example.com>"
   ```

   `COMPOSE_FILE` makes every command below, and the backup scripts, use the
   production file. Compose must be 2.24.4 or newer (`docker compose version`).

4. **Start it**, then register your own account first (§5):

   ```bash
   docker compose pull
   docker compose up -d
   ```

5. **Schedule the backup in §9.** Migrations now run unattended, so last
   night's dump is what you would go back to.

### What still needs a visit to the node

Watchtower replaces images, nothing else. A change to a compose file, the
Caddyfile or `.env` needs:

```bash
git pull
docker compose up -d
docker compose restart proxy     # only if the Caddyfile changed
```

### Rolling back

Set `REDWORKS_TAG=sha-<commit>` in `.env` and run `docker compose up -d`. That
pins both images, and Watchtower leaves them alone. Remove it to follow main.

**If a migration ran since that commit, undo it before pinning**, while the newer
backend is still running. An older image does not know the newer revision and
will refuse to start:

```bash
docker compose exec backend alembic downgrade <revision the old commit ends on>
```

### Building from source instead

Without `COMPOSE_FILE` set, the node builds its own images:

```bash
git pull
docker compose up -d --build
```

## 11. Release notes for upgrades

No release so far needs a manual step, but a few are worth knowing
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
