# Demo verification — 2026-11-29

Re-tested after fixing timezone interpretation, token persistence, snapshot
validation and ordering, and splitting the frontend into components and a data
hook. Used Python 3.12.12 and PostgreSQL 16.16 with synthetic data only. API
regressions used a separate `calendar_hub_test` database and a fresh isolated
schema per test. The running demo used its separate demo database.

| Check | Result |
| --- | --- |
| Fresh frontend `npm ci`, Node 24.15.0 | Passed |
| Production frontend `npm run build` | Passed |
| Backend dataset and normalization unit tests | 11 passed |
| Real PostgreSQL API regressions | 7 passed, none skipped |
| Frontend calendar arithmetic, month navigation and DST timeline tests | 3 passed |
| Production frontend → nginx 1.27.5 → real HTTP API → PostgreSQL → API readback | Passed |
| Login/logout, upload tokens, malformed payload and cross-source rejection | Passed |
| Snapshot edit/remove/add, replay and unchanged second source | Passed |
| Source enabled/color changes | Passed |
| `app.seed` importing through HTTP for both source tokens | Passed |
| Chromium desktop and Pixel 7 viewport: demo, errors/retry and delayed responses | 8 passed |
| Standalone Compose configuration validation, Compose 5.8.1 | Passed |

The final browser and full demo smoke checks used the production frontend bundle
served by native nginx 1.27.5, proxying to the real FastAPI process and PostgreSQL.
The nginx server block was taken from `frontend/nginx.conf`; only the local
listen port/bind address, static root path, and backend hostname were adapted.
Desktop and mobile screenshots were inspected.

Specific regressions verified:

- Offset-free 09:00 in Europe/Bratislava is stored as 08:00 UTC in winter and
  07:00 UTC in summer. Explicit offsets are preserved; ambiguous/nonexistent DST
  wall times require an explicit offset.
- A rotated upload token survives the application's startup path; the original
  bootstrap token is rejected afterward.
- Invalid snapshot metadata, dates, duplicate IDs and invalid JSONB text return
  HTTP 400, preserving both normalized events and the previous raw snapshot.
- Old or conflicting same-timestamp snapshots return HTTP 409. Exact replay
  preserves event IDs. Concurrent first uploads leave one latest snapshot and
  the newest event version.
- Session, refresh, save and logout failures are visible and recover through
  retry. A delayed response cannot overwrite a newly selected day.

A Docker engine was unavailable on the verification machine. Container image
builds and a complete clean-checkout Docker startup have **not** been executed
here. The production bundle and native nginx proxy were verified as above;
the Alpine container environment remains unverified. `.github/workflows/demo.yml` is prepared to run
those checks plus the API and browser scenarios on a clean Linux runner; its
remote result must be checked after pushing. No CI result is claimed by this report.

Run `python scripts/demo.py start` and `python scripts/demo.py verify` on a Docker
host, followed by the browser commands in [DEMO.md](DEMO.md), to reproduce the
container path. Re-run `load` before presenting to restore dates relative to today.
