# Calendar Hub

Calendar Hub is a self-hosted calendar consolidation app. It receives calendar snapshots from source adapters, stores the latest active event state, and presents a private web calendar.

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
- Avoid storing attendees by default.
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

Current token locations:

- VM: `~/calendar-hub/.env` -> `INITIAL_SOURCE_UPLOAD_TOKEN`
- Browser extension: Calendar Hub settings page -> provider-specific upload token

Generate new token:

```powershell
[Convert]::ToBase64String([System.Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).TrimEnd('=').Replace('+','-').Replace('/','_')
```

Apply on VM:

```bash
cd ~/calendar-hub
nano .env
docker compose up -d
```

Apply in the browser extension:

1. Open the extension Calendar Hub settings page.
2. Replace the matching provider upload token.
3. Rebuild the dev XPI:

```powershell
cd D:\GIT\outlook-json-extractor
.\package-dev.ps1
```

4. Reinstall the XPI in Firefox Developer Edition.

Rotate immediately after accidental exposure. For routine use, every 30-90 days is reasonable.

## Security Model

- App login is required.
- Snapshot uploads use a separate bearer token.
- VM access should use SSH keys.
- Access is private-first through Tailscale.
- Logs should avoid event titles, descriptions, meeting links, and attendees.
- Attendees are not persisted in the MVP.

Current private setup uses HTTP over Tailscale. That is acceptable for local/private testing, but HTTPS should be added later for defense in depth.

## Data Policy

Calendar Hub is not the source of truth. Source calendars remain authoritative.

For the MVP:

- Keep only active normalized events.
- Keep only the latest raw snapshot per source.
- Do not keep historical event archives.
- Do not require database backups for correctness.
- Make rebuild-from-latest-snapshot straightforward.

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
