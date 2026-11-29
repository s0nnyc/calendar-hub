# Calendar Hub

Calendar Hub is a self-hosted calendar consolidation app. It receives calendar snapshots from source adapters, stores the latest active event state, and presents a private web calendar.

Licensed under the [MIT License](LICENSE). Third-party dependencies retain their own licenses.

## Synthetic Portfolio Demo

No Outlook/Google account, company data, private extractor, or existing `.env` is required.
With Python 3.10+ and Docker Compose v2 installed, run from a fresh checkout:

```bash
python scripts/demo.py start
```

Open `http://localhost:5174`. Read the generated login in `data/demo.env`.
The demo uses its own Compose project, PostgreSQL volume, generated credentials,
and loopback ports. It does not use the normal deployment configuration.

```bash
python scripts/demo.py update  # move, remove and add today's Studio events
python scripts/demo.py load    # restore baseline, regenerate relative to today
python scripts/demo.py verify  # authenticated HTTP integration checks
python scripts/demo.py stop    # stop demo; keep its database and credentials
```

See [the demo guide](docs/DEMO.md) for the presentation script, clean installation
checks, desktop/mobile browser tests, and the boundary between Hub and adapters.

The current working setup is:

```text
Calendar Web JSON Extractor
  -> Calendar Hub ingest API on Ubuntu VM
  -> PostgreSQL
  -> React web UI
```

Access is private-first through Tailscale. Public HTTPS can be added later.

## Goals

- Provide one consolidated read-only calendar view.
- Work well as a mobile Progressive Web App.
- Accept push-based calendar snapshots from browser extensions or other source adapters.
- Keep the source model reusable for multiple calendar accounts.
- Keep attendees out of normalized event rows; source adapters control which fields are retained in raw snapshots.
- Keep the database disposable: the latest source snapshot can rebuild the active view.

## Non-Goals For The MVP

- Editing source calendar events.
- Responding to meeting invitations.
- Full CalDAV server behavior.
- Native mobile apps.
- Multi-user sharing.
- Long-term event archive or audit history.
- Search.

## Stack

- Backend: FastAPI
- Frontend: React
- Database: PostgreSQL
- Deployment: Docker Compose
- Current access: Tailscale private network
- Future access: HTTPS reverse proxy

## Environment

Create `.env` from [.env.example](./.env.example):

```bash
cp .env.example .env
```

Important values:

```text
APP_BASE_URL=http://<tailscale-ip-or-hostname>:5173
POSTGRES_DB=calendar_hub
POSTGRES_USER=calendar_hub
POSTGRES_PASSWORD=<strong-db-password>
ADMIN_USERNAME=<app-login-username>
ADMIN_PASSWORD=<app-login-password>
SESSION_SECRET=<strong-random-secret>
INITIAL_SOURCE_SLUG=work-outlook
INITIAL_SOURCE_DISPLAY_NAME=Work Outlook
INITIAL_SOURCE_COLOR=#16a34a
INITIAL_SOURCE_UPLOAD_TOKEN=<strong-upload-token>
```

Do not commit `.env`.

Generate a random upload token in PowerShell:

```powershell
[Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).TrimEnd('=').Replace('+','-').Replace('/','_')
```

Generate a random secret on Linux:

```bash
openssl rand -base64 48 | tr '+/' '-_' | tr -d '='
```

## Run Locally

From the project folder:

```powershell
cd D:\GIT\calendar-hub
docker compose up --build
```

Open:

```text
http://localhost:5173
```

The frontend container proxies `/api/*` to the backend container.

Health check:

```powershell
curl -i http://localhost:8000/api/health
```

## Run On VM

Start services:

```bash
cd ~/calendar-hub
docker compose up --build -d
```

Check status:

```bash
docker compose ps
curl -i http://localhost:8000/api/health
docker compose logs backend --tail=120
```

Open the app from a Tailscale-connected device:

```text
http://<tailscale-ip-or-hostname>:5173
```

Log in with `ADMIN_USERNAME` and `ADMIN_PASSWORD` from `.env`.

## Stop And Restart

Stop services:

```bash
cd ~/calendar-hub
docker compose down
```

Start services:

```bash
cd ~/calendar-hub
docker compose up -d
```

Rebuild after code changes:

```bash
cd ~/calendar-hub
docker compose up --build -d
```

## Pull Updates From Git

Minimal update on VM:

```bash
cd ~/calendar-hub
git pull --ff-only
docker compose up --build -d
```

If the VM has local edits:

```bash
cd ~/calendar-hub
git stash push -u -m "vm-local-before-pull"
git pull --ff-only
docker compose up --build -d
```

## Import Existing Snapshot

Copy a snapshot JSON file to the VM, then import it:

```bash
cd ~/calendar-hub
docker compose cp /path/on/vm/latest.json backend:/tmp/latest.json
docker compose exec backend python -m app.seed /tmp/latest.json --source work-outlook
```

For the current Outlook extractor source, replace `work-outlook` with the source slug configured in `.env`.

The importer calls the running HTTP API at `http://localhost:8000`; the backend
must be healthy. It uses `INITIAL_SOURCE_UPLOAD_TOKEN` for the initial source.
For another source, provide its own token through an environment variable and
name that variable with `--token-env` (never put a token in a command argument):

```bash
# OTHER_SOURCE_TOKEN must already be set in the shell environment.
docker compose exec -e OTHER_SOURCE_TOKEN backend python -m app.seed /tmp/latest.json --source personal-google --token-env OTHER_SOURCE_TOKEN
```

Use `--base-url` when importing into an API at another address. The CLI reads
process environment variables; Docker Compose supplies them from the deployment's
configuration. It does not read a host `.env` by itself.

Real snapshots can contain proprietary event details. Do not commit them.

## Snapshot Upload API

Endpoint:

```http
POST /api/sources/{sourceSlug}/snapshots
Authorization: Bearer <upload-token>
Content-Type: application/json
```

The source slug identifies the calendar account in Calendar Hub.

Example health and ingest checks from a Tailscale-connected client:

```powershell
curl -i http://<tailscale-ip>:8000/api/health
```

Minimal empty snapshot test:

```powershell
curl -i -X POST "http://<tailscale-ip>:8000/api/sources/work-outlook/snapshots" `
  -H "Content-Type: application/json" `
  -H "Authorization: Bearer <upload-token>" `
  --data '{"schemaVersion":1,"source":{"type":"outlook-web","displayName":"Work Outlook"},"window":{"start":"2026-05-01T00:00:00Z","end":"2026-05-31T23:59:59Z"},"generatedAt":"2026-05-01T12:00:00Z","events":[]}'
```

Expected response:

```json
{"ok":true}
```

Snapshots must include `generatedAt` (or legacy `receivedAt`) with an explicit
UTC offset. Older timestamps return HTTP 409. An exact replay at the same
timestamp succeeds without replacing events; different content at that timestamp
returns 409. Malformed snapshots and duplicate active event IDs return HTTP 400
without changing the previously accepted snapshot. See the
[ingest semantics](docs/ARCHITECTURE.md#ingest-semantics) for timezone rules.

## Verify Extension Ingest

Watch backend logs:

```bash
cd ~/calendar-hub
docker compose logs -f backend
```

Expected log after Outlook extension upload:

```text
POST /api/sources/<source-slug>/snapshots HTTP/1.1" 200 OK
```

In the Calendar Hub UI, open Settings and check:

- source display name
- last sync timestamp
- event count
- enabled state

## Add Another Source

Open Settings in the Calendar Hub UI and use the source form to create another source, for example:

```text
slug: personal-google
source type: google-calendar
display name: Personal Google
color: #2563eb
upload token: <generated token>
```

Use that slug and token in the matching provider section of the browser extension settings. Snapshot uploads remain source-specific, so Outlook and Google can coexist in the same event view.

Calendar Hub accepts both the existing Outlook-shaped event summaries and native Google Calendar event fields such as `summary`, `iCalUID`, `start.dateTime`, `start.date`, `end.dateTime`, `end.date`, `hangoutLink`, and `conferenceData.entryPoints`.

## Rotate Upload Token

Token rotation means replacing the bearer token used by a source adapter to upload snapshots.

1. Sign in to Calendar Hub and open Settings.
2. For the source, generate a new upload token, copy it, and click Save.
3. Set the same token in the external adapter's provider configuration.
4. Upload a fresh snapshot to confirm the adapter can authenticate.

The token hash stored in PostgreSQL is authoritative and survives restarts.
`INITIAL_SOURCE_UPLOAD_TOKEN` is used only when creating the initial source in a
new database. Changing that environment variable does not rotate an existing
source. For CLI imports after rotation, put the current token in a separate
environment variable and pass its name with `--token-env`.

## Security Model

- App login is required.
- Snapshot uploads use a separate bearer token.
- VM access should use SSH keys.
- Access is private-first through Tailscale.
- Logs should avoid event titles, descriptions, meeting links, and attendees.
- Normalized event rows do not contain attendees. The latest raw snapshot is stored as received and can contain attendee data supplied by the adapter.

Current private setup uses HTTP over Tailscale. That is acceptable for local/private testing, but HTTPS should be added later for defense in depth.

## Data Policy

Calendar Hub is not the source of truth. Source calendars remain authoritative.

For the MVP:

- Keep only active normalized events.
- Keep only the latest raw snapshot per source.
- Do not keep historical event archives.
- Do not require database backups for correctness.
- Make rebuild-from-latest-snapshot straightforward.

The API does not strip attendee fields from the raw snapshot. Attendee names,
email addresses, and other extra fields are retained if the source adapter sends
them. Adapters must remove those fields before upload when they should not be
stored. The synthetic portfolio demo contains no attendee data.

## Repository Hygiene

This repository should stay reusable:

- Use anonymized names in committed docs and examples.
- Keep real source names, upload tokens, domains, and admin credentials in `.env`.
- Commit `.env.example`, not `.env`.
- Commit sample payloads only after removing proprietary event details.

## Future Work

- HTTPS reverse proxy for public or private endpoint.
- Extension options page so upload URL/token are not hardcoded in `background.js`.
- Push notifications for upcoming events.
- Additional calendar sources.
- Optional ICS feed output.
- Better duplicate detection across sources.

## Next Feature: Automatic Token Rotation

Goal:

- Replace static long-lived upload token in source adapters with short-lived access tokens.

Proposed flow:

1. Extension stores bootstrap credentials in options:
   - `baseUrl`
   - `sourceSlug`
   - `clientId`
   - `clientSecret`
2. Extension requests short-lived token:
   - `POST /api/sources/{sourceSlug}/token/issue`
3. Backend validates bootstrap credentials and returns:
   - `accessToken`
   - `expiresAt`
4. Extension uploads snapshots with bearer `accessToken` to:
   - `POST /api/sources/{sourceSlug}/snapshots`
5. Extension refreshes token automatically before expiry.

Proposed defaults:

- Access token TTL: 10-30 minutes.
- Refresh threshold: when less than 2 minutes remain.
- Bootstrap secret rotation: every 60-90 days or immediately on suspected leak.

Implementation notes:

- Keep `/snapshots` endpoint behavior unchanged except token validation source.
- Add backend support for key rollover so already-issued short-lived tokens remain valid until they expire.
- Keep logs free of token values and event content.
