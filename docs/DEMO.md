# Calendar Hub: synthetic portfolio demo

This demo proves the implemented path: **adapter → authenticated snapshot API →
normalization → PostgreSQL → React calendar**. Every event is invented. The Hub
does not need access to any company account, Outlook, or Google to demonstrate it.

## Start from a clean checkout

Requirements: Git, Python 3.10+, a running Docker engine, and Docker Compose v2
with `up --wait` support. No local Python packages or Node installation are
required for the container demo. Ports 5174 and 8001 must be available.

```bash
git clone <repository-url> calendar-hub
cd calendar-hub
python scripts/demo.py start
```

The first build downloads dependencies. Open `http://localhost:5174` and sign in
with `ADMIN_USERNAME` and `ADMIN_PASSWORD` from the generated `data/demo.env`.
In PowerShell, view it with `Get-Content data/demo.env`; on Linux/macOS, use
`cat data/demo.env`. Keep this file out of screenshots and recordings.

Isolation is explicit:

- A standalone `compose.demo.yml`, project `calendar-hub-demo`, and a separate
  PostgreSQL volume; normal `docker-compose.yml` is not merged in.
- Only the generated `data/demo.env` is supplied; the private root `.env` is not read.
- The demo's web and backend ports bind to loopback, at 5174 and 8001.
- Credentials and source upload tokens are random, generated once and reused.
- `data/` is ignored by Git. No real snapshots are copied or anonymized.

The normal deployment can stay running on ports 5173/8000. Do not edit its `.env`
to prepare this demo. Demo commands refuse writes without the demo environment
and expected source slugs, and refuse databases containing other sources.

## A three-minute presentation

1. **Login:** explain that browser sessions and adapter upload tokens are separate.
2. **Combined calendar:** today has green Studio events and blue Client projects
   events, an overlap at 10:15, and the all-day Atlas demo milestone. Open an event
   to show details and a deliberately fictional `example.com` meeting link.
3. **Sources:** open Settings. Show the two names, colors, last sync, and counts:
   Studio has 16 active events, Client projects has 17. Disable Client projects,
   save, then enable and save again to demonstrate filtering. A color/name edit
   also applies to the combined calendar.
4. **Adapter update:** run the command below while keeping today's calendar open.

   ```bash
   python scripts/demo.py update
   ```

   Studio planning moves from 09:00 to 09:30 and gains an “updated” title;
   today's Prototype workshop disappears; Design handoff appears at 14:00.
   Client projects stays intact. The UI refreshes every 15 seconds and on focus;
   a browser reload also shows the change immediately. Event details follow the
   current event list; a replaced or removed event closes the old detail panel.
5. **Boundary:** show the diagram below. Explain that real-provider extraction
   is an external adapter and is not required for this demonstration.

Restore the original state or refresh dates before another presentation:

```bash
python scripts/demo.py load
```

Each load generates eight days, from yesterday to six days ahead, using
`Europe/Bratislava` and timezone-aware timestamps across DST. Events are generated
on weekends too, so today's calendar always has content. Stable fictional IDs
allow snapshot replacement without accumulating events. Cancelled/declined
examples are uploaded but filtered during normalization. Re-run `load` before a
later presentation; the app does not regenerate demo data in the background.

## What is included

```mermaid
flowchart LR
    subgraph Repo[Calendar Hub repository]
        Demo[Two synthetic adapters: app.demo] --> API[Authenticated snapshot API]
        Import[JSON adapter: app.seed] --> API
        API --> Normalize[Normalization]
        Normalize --> DB[(PostgreSQL)]
        DB --> UI[Login, calendar, source settings]
    end
    Private[External private browser extractor] -. Same snapshot contract .-> API
```

Included: FastAPI backend, normalization, database models, React UI, deployment
configuration, generic HTTP importer, synthetic adapters, and verification scripts.

Excluded: the separate browser extractor's code, extension packaging, browser
profiles, provider sessions, company-specific configuration, and real calendar
snapshots. The private extractor is not a submodule or a dependency of this repo.
Its real-provider behavior is a separate integration claim; this demo proves the
Hub pipeline using the same authenticated ingest endpoint.

## Verify the installation

```bash
python scripts/demo.py verify
```

The checks run through the frontend's nginx proxy and the real backend/database.
They cover login/logout, unauthorized reads/writes, invalid and cross-source
tokens, malformed snapshots, both provider shapes, all-day events, cancelled and
declined filtering, edits/removals/additions, replay without duplicates, source
isolation, enabled/color settings, and both sources through the fixed importer.
The verifier restores baseline data afterward. Do not run it concurrently with
the browser tests or a live presentation: it intentionally changes demo data.

For desktop and mobile Chromium checks, install Node 22.12+ (or Node 24+):

```bash
cd frontend
npm ci
npm test
npx playwright install chromium
npm run test:demo
```

These checks sign in through the UI, open event details, hide/re-enable a source,
upload a synthetic change, verify it in the calendar, and sign out. They use only
the generated demo credentials. Run after `start` or `load`, with today's baseline.
They also cover visible errors and retry after session/calendar outages, failed
source saves and logout, and a delayed response while switching calendar days.
`npm test` checks calendar-day arithmetic and timeline positions across DST,
plus month navigation from the 31st into a shorter month.
The GitHub Actions workflow `.github/workflows/demo.yml` performs a fresh Docker
build, API checks, date/DST checks, and desktop/mobile UI checks on each push/PR.
Frontend versions are pinned and Docker uses `npm ci` with `package-lock.json`.

For generated JSON files without any server writes, from the backend directory
with its requirements installed:

```bash
python -m app.demo generate --output ../data/demo-snapshots
# Optional reproducible anchor and timezone:
python -m app.demo generate --date 2026-11-29 --timezone Europe/Bratislava --output ../data/demo-snapshots
```

Backend regression tests require `backend/requirements-dev.txt`. Date and
normalization unit tests can run without a database. For all tests, set
`TEST_DATABASE_URL` to a disposable PostgreSQL database whose name ends in
`_test` (PowerShell: `$env:TEST_DATABASE_URL = 'postgresql+psycopg://...'`).
Each API test creates and removes only its own randomly named schema there;
never point this variable at the demo or a real deployment database.

```bash
python -m pip install -r requirements-dev.txt
# Export TEST_DATABASE_URL in your shell to include PostgreSQL regressions.
python -m unittest discover -s tests -v
```

The API tests cover token persistence through startup, local timezone readback,
atomic rejection of malformed/duplicate events, stale/conflicting timestamps,
idempotent replay, empty snapshots, and concurrent first uploads. Without
`TEST_DATABASE_URL`, these PostgreSQL tests are explicitly reported as skipped.

## Stop and troubleshoot

```bash
python scripts/demo.py stop
```

This stops only the demo project and preserves credentials/data for next time.
Keep `data/demo.env` with the retained database: changing its PostgreSQL password
without recreating that demo database will prevent reconnection.

If startup fails, confirm Docker is running and inspect only this stack:

```bash
docker compose --env-file data/demo.env -f compose.demo.yml -p calendar-hub-demo ps
docker compose --env-file data/demo.env -f compose.demo.yml -p calendar-hub-demo logs --tail=80
```

If a port is occupied, stop the application using that port or change the loopback
port in `compose.demo.yml` and `APP_BASE_URL` in `data/demo.env` together. Use
`DEMO_UI_URL` for browser tests if the frontend URL changes.
