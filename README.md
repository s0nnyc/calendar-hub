# Calendar Hub

Calendar Hub is a self-hosted calendar consolidation app for people who need one private view across multiple calendar accounts, especially when some sources cannot be accessed through normal APIs.

The first intended source is an Outlook Web browser extension that captures an authoritative calendar snapshot and uploads it to Calendar Hub. The server stores the latest active event state and presents it in a mobile-first web app.

## Goals

- Provide one consolidated read-only calendar view.
- Work well as a mobile Progressive Web App (PWA).
- Accept push-based calendar snapshots from browser extensions or other source adapters.
- Keep the source model reusable for multiple companies, clients, or accounts.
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

## High-Level Architecture

```text
Calendar source
  -> source adapter / browser extension
  -> HTTPS snapshot upload
  -> Calendar Hub API
  -> normalized active events
  -> mobile-first React PWA
```

Calendar Hub is designed around source adapters. A source adapter converts a calendar account into a clean snapshot payload. The server receives that snapshot, redacts unsupported fields, replaces active events for the covered source window, and serves the consolidated view.

## Planned Stack

- Backend: FastAPI
- Frontend: React
- Database: PostgreSQL
- Deployment: Docker Compose
- Reverse proxy: Caddy
- Target OS: Ubuntu LTS

## Local Run

Create `.env` from `.env.example`, then start the core services:

```powershell
docker compose up --build
```

Open:

```text
http://localhost:5173
```

The frontend container proxies `/api/*` to the backend container.

## Import An Existing Snapshot

After the stack is running, import a snapshot JSON file into the configured initial source:

```powershell
docker compose exec backend python -m app.seed /path/in/container/latest.json
```

For local development on Windows, mount or copy the snapshot into the project first, then pass the container path. Real snapshots may contain proprietary event details; do not commit them.

## Security Model

- App login is required.
- Snapshot uploads use a separate bearer token.
- Admin/deployment access should use SSH keys and preferably a private network such as Tailscale.
- Logs should avoid event titles, descriptions, and meeting links.
- Attendees are not persisted in the MVP.

## Data Policy

Calendar Hub is not the source of truth. The source calendars remain authoritative.

For the MVP:

- Keep only active normalized events.
- Keep only the latest raw snapshot per source.
- Do not keep historical event archives.
- Do not require database backups for correctness.
- Make rebuild-from-latest-snapshot straightforward.

## MVP Views

- Day timeline
- Week view
- Event detail page
- Source settings for display name, color, and enabled state

## Snapshot Upload

Planned endpoint:

```http
POST /api/sources/{sourceSlug}/snapshots
Authorization: Bearer <upload-token>
Content-Type: application/json
```

The source slug identifies the calendar account in Calendar Hub. Example slugs should be generic, such as:

```text
work-outlook
client-a-outlook
personal-calendar
```

Do not commit real company names, customer names, credentials, or source tokens.

## Repository Hygiene

This repository should stay reusable:

- Use anonymized names in committed docs and examples.
- Keep real source names, upload tokens, domains, and admin credentials in environment files that are not committed.
- Commit `.env.example`, not `.env`.
- Commit sample payloads only after removing proprietary event details.
