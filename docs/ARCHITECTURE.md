# Architecture

This document captures the intended MVP architecture for Calendar Hub.

## Product Shape

Calendar Hub is a single-user, self-hosted calendar consolidation app. It is designed for cases where normal provider APIs may not be available, so calendar sources can push snapshots into a central server.

The backend accepts Outlook-shaped and Google-shaped snapshots. Provider/browser
extraction runs in external adapters; it is not part of this repository. The
included synthetic adapters exercise the same authenticated API with fictional
data. See [the demo guide](DEMO.md) for the runnable boundary and diagram.

## Core Requirements

- Single-user MVP.
- Near-realtime updates after a source uploads a snapshot.
- Mobile-first PWA experience.
- Full event detail view, excluding attendees.
- Multiple sources visible in one consolidated calendar.
- Manual source display name, color, and enabled state.
- Public HTTPS app access with app login.
- Tailscale or similar private network for administration.
- Separate bearer token for snapshot uploads.

## Deployment Topology

```text
User device
  -> HTTPS
  -> Caddy
  -> React frontend
  -> FastAPI backend
  -> PostgreSQL

Outlook Web extension
  -> HTTPS POST
  -> Caddy
  -> FastAPI ingest endpoint
  -> PostgreSQL
```

Docker Compose services:

- `caddy`: TLS and reverse proxy.
- `backend`: FastAPI API server.
- `frontend`: React app.
- `postgres`: application database.

## Source Model

A source represents one calendar account.

Example fields:

```text
source_slug
source_type
display_name
color
enabled
upload_token_hash
created_at
updated_at
last_snapshot_at
last_success_at
last_event_count
```

The MVP does not need a separate customer/company entity. If multiple clients or companies are needed, represent each as a clearly named source.

## Snapshot Ingest Contract

Implemented endpoint:

```http
POST /api/sources/{sourceSlug}/snapshots
Authorization: Bearer <upload-token>
Content-Type: application/json
```

Canonical payload shape:

```json
{
  "schemaVersion": 1,
  "source": {
    "type": "outlook-web",
    "displayName": "Work Outlook"
  },
  "window": {
    "start": "2026-04-01T00:00:00Z",
    "end": "2026-06-30T23:59:59Z"
  },
  "generatedAt": "2026-04-30T20:00:00Z",
  "events": []
}
```

The source slug comes from the URL, not from the payload. This lets the same adapter be reused for multiple accounts.

## Event Normalization

The backend should normalize source events into a provider-neutral shape.

Candidate fields:

```text
id
source_slug
source_event_id
source_uid
dedupe_key
title
description
location
join_url
organizer_name
starts_at
ends_at
timezone
is_all_day
status
is_cancelled
is_declined
raw_fingerprint
created_at
updated_at
last_seen_at
```

Normalized event rows do not contain attendees. The latest raw snapshot is
stored as received, including any attendee fields supplied by the adapter.
The API does not remove those fields; adapters must omit them before upload
when attendee data should not be retained.

## Ingest Semantics

For a valid snapshot:

1. Authenticate upload token for the source.
2. Validate payload shape.
3. Store or replace the latest raw snapshot for that source.
4. Normalize events.
5. Keep attendees out of normalized event rows. The latest raw payload is stored
   as received; adapters must remove attendees before upload if raw retention
   must exclude them too. The synthetic demo never includes attendees.
6. Hide cancelled events.
7. Hide declined events if the source indicates declined status.
8. Replace all active events for that source. The uploaded snapshot is
   authoritative for the entire active source view, including when its window changes.

The server should accept arbitrary source windows. The first Outlook target window is previous month, current month, and next month.

Snapshot ordering and validation:

- `generatedAt`, or the legacy `receivedAt` alias, is required and must have an
  explicit UTC offset. Adapters must keep their clocks synchronized and retain
  that timestamp when retrying the same snapshot.
- Older snapshots return HTTP 409. An identical replay with the same timestamp
  returns success without changing event IDs. Changed content at the same
  timestamp returns 409; generate a newer snapshot for a real update.
- A PostgreSQL row lock on the source serializes uploads, including concurrent
  first uploads where no latest-snapshot row exists yet.
- Invalid metadata, malformed active events, duplicate active event IDs, invalid
  date ranges, and fields exceeding database limits return HTTP 400 before any
  stored data is changed. Cancelled and declined events are intentionally omitted.
- Offset-free event times use nested `start.timeZone` / `end.timeZone` or the
  event's `timezone` / `timeZone`, using IANA names. Explicit UTC offsets take
  precedence. Legacy event times with neither zone nor offset use UTC.
- Unknown zones and nonexistent or ambiguous local DST times return HTTP 400.
  Adapters must supply an explicit offset to disambiguate repeated local times.
- The raw snapshot is retained as supplied; JSON text must be valid Unicode
  without null characters, and numbers must be finite for PostgreSQL JSONB.

## Data Retention

MVP policy:

- Keep only current active normalized events.
- Keep only latest raw snapshot per source.
- No event history.
- No database backup requirement.

The database is treated as rebuildable from latest snapshots.

## Authentication

Separate concerns:

- VM access: SSH keys, preferably over Tailscale.
- App access: login with long-lived session.
- Snapshot upload: bearer token per source.

Admin username and password should be configured through environment variables for the MVP.

Initial-source settings bootstrap a new source. Its stored upload token hash
remains authoritative after rotation through the UI; startup never resets it to
the environment's bootstrap token.

## UI

MVP screens:

- Login.
- Day timeline.
- Event detail page.
- Source settings.

PWA:

- Add a web app manifest from day one.
- Add service worker and push notifications later.

## Logging

Logs should include technical status but avoid sensitive event content.

Allowed:

- source slug
- event counts
- snapshot timestamps
- validation errors without event titles
- sync duration

Avoid:

- event titles
- descriptions
- meeting links
- attendees

## Future Enhancements

- PWA push notifications for upcoming events.
- ICS feed output.
- Additional Outlook/company calendars.
- ICS source adapter.
- CalDAV source adapter or mirror.
- Event dedupe by UID, time, and title.
- Per-source redaction rules.
- Optional short snapshot rollback buffer.

