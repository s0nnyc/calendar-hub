"""Synthetic adapters and HTTP smoke checks; no real calendar access is needed."""

import argparse
from datetime import date, datetime, time, timedelta, timezone
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from urllib.parse import urlencode
from zoneinfo import ZoneInfo

from app.api_client import ApiClient, ApiError

SOURCES = (
    ("studio", "Studio", "#16a34a", "outlook-web", "INITIAL_SOURCE_UPLOAD_TOKEN"),
    ("client-projects", "Client projects", "#2563eb", "google-calendar", "DEMO_CLIENT_UPLOAD_TOKEN"),
)


def snapshots(anchor: date, tz_name: str = "Europe/Bratislava", updated: bool = False) -> dict[str, dict]:
    """Stable fictional IDs, eight days of events, timezone-aware relative dates."""
    tz = ZoneInfo(tz_name)

    def at(offset: int, hour: int, minute: int = 0) -> datetime:
        return datetime.combine(anchor + timedelta(days=offset), time(hour, minute), tzinfo=tz)

    studio, clients = [], []
    for offset in range(-1, 7):
        day = (anchor + timedelta(days=offset)).isoformat()
        for key, title, hour, minute, duration in (
            ("standup", "Studio planning", 9, 0, 30),
            ("focus", "Prototype workshop", 10, 0, 90),
        ):
            if updated and offset == 0 and key == "focus":
                continue
            start = at(offset, hour, minute)
            if updated and offset == 0 and key == "standup":
                start += timedelta(minutes=30)
                title = "Studio planning - updated"
            studio.append({
                "id": f"studio-{day}-{key}", "subject": title,
                "start": start.isoformat(), "end": (start + timedelta(minutes=duration)).isoformat(),
                "timezone": tz_name, "location": {"displayName": "Demo studio"},
                "organizer": {"name": "Studio team"},
                "description": "Fictional portfolio demo event. No customer data.",
                "joinUrl": "https://example.com/demo/studio",
            })
        for key, title, hour, minute, duration in (
            ("review", "Project Atlas review", 10, 15, 45),
            ("planning", "Project Beacon planning", 15, 0, 60),
        ):
            start = at(offset, hour, minute)
            clients.append({
                "id": f"client-{day}-{key}", "iCalUID": f"{day}-{key}@example.com",
                "summary": title,
                "start": {"dateTime": start.isoformat(), "timeZone": tz_name},
                "end": {"dateTime": (start + timedelta(minutes=duration)).isoformat(), "timeZone": tz_name},
                "location": "Demo project room", "organizer": {"displayName": "Project team"},
                "description": "Synthetic project; names and meeting links are fictional.",
                "hangoutLink": "https://example.com/demo/projects", "status": "confirmed",
            })
    if updated:
        studio.append({
            "id": f"studio-{anchor}-handoff", "subject": "Design handoff - new",
            "start": at(0, 14).isoformat(), "end": at(0, 14, 45).isoformat(),
            "description": "Added by the synthetic adapter's second snapshot.",
        })
    clients.append({
        "id": f"client-{anchor}-milestone", "summary": "Atlas demo milestone",
        "start": {"date": anchor.isoformat()},
        "end": {"date": (anchor + timedelta(days=1)).isoformat()},
    })
    # These are intentionally filtered by normalization, in both provider shapes.
    studio.append({"id": "cancelled-demo", "subject": "Cancelled demo event", "isCancelled": True,
                   "start": at(0, 12).isoformat(), "end": at(0, 13).isoformat()})
    clients.append({"id": "declined-demo", "summary": "Declined demo event", "responseStatus": "declined",
                    "start": {"dateTime": at(0, 12).isoformat()}, "end": {"dateTime": at(0, 13).isoformat()}})
    result = {}
    for source, events in zip(SOURCES, (studio, clients)):
        slug, name, _, kind, _ = source
        result[slug] = {
            "schemaVersion": 1, "source": {"type": kind, "displayName": name},
            "window": {"start": at(-1, 0).isoformat(), "end": at(7, 0).isoformat()},
            "generatedAt": datetime.now(timezone.utc).isoformat(), "events": events,
        }
    return result


def check(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def advance_timestamp(payload: dict, *previous: dict) -> None:
    # Some platforms have coarse wall-clock resolution. Distinct demo versions
    # must still get distinct timestamps; replay uploads retain the exact value.
    candidates = [datetime.now(timezone.utc)]
    candidates.extend(datetime.fromisoformat(item["generatedAt"]) + timedelta(microseconds=1)
                      for item in (payload, *previous))
    payload["generatedAt"] = max(candidates).isoformat()


def expect_status(client: ApiClient, expected: int, method: str, path: str, payload=None, **kwargs) -> None:
    try:
        client.request(method, path, payload, **kwargs)
    except ApiError as exc:
        check(exc.status == expected, f"Expected HTTP {expected}, got {exc.status}: {path}")
    else:
        raise RuntimeError(f"Expected HTTP {expected}: {path}")


def provision(client: ApiClient, tokens: dict[str, str]) -> None:
    existing = {source["slug"] for source in client.request("GET", "/api/sources")}
    check(existing <= {source[0] for source in SOURCES}, "Unexpected sources: refusing to modify a non-demo database.")
    for slug, name, color, kind, _ in SOURCES:
        payload = {"displayName": name, "color": color, "uploadToken": tokens[slug]}
        if slug in existing:
            client.request("PATCH", f"/api/sources/{slug}", {**payload, "enabled": True})
        else:
            client.request("POST", "/api/sources", {**payload, "slug": slug, "sourceType": kind})


def upload(client: ApiClient, payloads: dict, tokens: dict[str, str]) -> None:
    for slug, payload in payloads.items():
        result = client.request("POST", f"/api/sources/{slug}/snapshots", payload, token=tokens[slug])
        expected = 16 if slug == "studio" else 17
        check(result.get("acceptedEvents") == expected, f"Unexpected accepted event count for {slug}.")
        print(f"{slug}: {expected} active synthetic events uploaded.")


def event_path(payloads: dict) -> str:
    window = payloads["studio"]["window"]
    return "/api/events?" + urlencode({"start": window["start"], "end": window["end"]})


def verify(client: ApiClient, base_url: str, payloads: dict, updated: dict, tokens: dict[str, str]) -> None:
    anonymous = ApiClient(base_url)
    expect_status(anonymous, 401, "GET", "/api/events")
    expect_status(anonymous, 401, "GET", "/api/sources")
    expect_status(anonymous, 401, "POST", "/api/auth/login", {"username": "demo", "password": "wrong"})
    expect_status(anonymous, 401, "POST", "/api/sources", {"slug": "unauthorized", "displayName": "X", "uploadToken": "X"})
    for token in (None, "incorrect-token", tokens["client-projects"]):
        expect_status(anonymous, 401, "POST", "/api/sources/studio/snapshots", payloads["studio"], token=token)
    expect_status(anonymous, 400, "POST", "/api/sources/studio/snapshots", {"events": "invalid"}, token=tokens["studio"])
    path = event_path(payloads)
    baseline = client.request("GET", path)
    check(len(baseline) == 33, "Expected 33 normalized events across two sources.")
    check(not any(e["title"] in {"Cancelled demo event", "Declined demo event"} for e in baseline), "Filtered events leaked.")
    check(any(e["isAllDay"] for e in baseline), "All-day event missing.")
    check(all(e["sourceColor"] and e["sourceDisplayName"] for e in baseline), "Source metadata missing.")
    client_events = [e for e in baseline if e["sourceSlug"] == "client-projects"]
    try:
        upload(client, {"studio": updated["studio"]}, tokens)
        after = client.request("GET", path)
        titles = {e["title"] for e in after}
        check("Studio planning - updated" in titles and "Design handoff - new" in titles, "Snapshot update missing.")
        check(sum(e["title"] == "Prototype workshop" for e in after) == 7, "Removed workshop is still present.")
        before_planning = [e for e in baseline if e["title"] == "Studio planning"]
        moved = next(e for e in after if e["title"] == "Studio planning - updated")
        check(any(datetime.fromisoformat(moved["startsAt"]) - datetime.fromisoformat(e["startsAt"]) == timedelta(minutes=30)
                  for e in before_planning), "Planning did not move by 30 minutes.")
        check(len(after) == 33, "Snapshot replacement created duplicates or stale events.")
        check([e for e in after if e["sourceSlug"] == "client-projects"] == client_events, "Updating Studio changed the other source.")
        # Replaying the snapshot must not accumulate events.
        upload(client, {"studio": updated["studio"]}, tokens)
        check(len(client.request("GET", path)) == 33, "Snapshot replay duplicated events.")
        client.request("PATCH", "/api/sources/client-projects", {"enabled": False, "color": "#9333ea"})
        check(len(client.request("GET", path)) == 16, "Disabled source still visible.")
        client.request("PATCH", "/api/sources/client-projects", {"enabled": True})
        restored = client.request("GET", path)
        check(len(restored) == 33, "Re-enabled source missing.")
        check(all(e["sourceColor"] == "#9333ea" for e in restored if e["sourceSlug"] == "client-projects"), "Source color update missing.")
        # Regression for the old seed.py request-argument/token mismatch, over HTTP.
        with tempfile.TemporaryDirectory() as directory:
            for slug, _, _, _, token_env in SOURCES:
                snapshot_file = Path(directory) / f"{slug}.json"
                advance_timestamp(payloads[slug], updated[slug])
                snapshot_file.write_text(json.dumps(payloads[slug]), encoding="utf-8")
                subprocess.run([sys.executable, "-m", "app.seed", str(snapshot_file), "--source", slug,
                                "--base-url", base_url, "--token-env", token_env], check=True)
        expect_status(anonymous, 401, "GET", "/api/auth/me")
        client.request("POST", "/api/auth/logout")
        expect_status(client, 401, "GET", "/api/auth/me")
    finally:
        client.request("POST", "/api/auth/login", {"username": os.environ["ADMIN_USERNAME"], "password": os.environ["ADMIN_PASSWORD"]})
        provision(client, tokens)
        for payload in payloads.values():
            advance_timestamp(payload, updated["studio"], updated["client-projects"])
        upload(client, payloads, tokens)
    print("PASS: login/logout, source tokens, normalization, snapshot replacement/replay, source settings, and importer for both sources.")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["generate", "load", "update", "verify"])
    parser.add_argument("--base-url", default="http://localhost:8000")
    parser.add_argument("--timezone", default="Europe/Bratislava")
    parser.add_argument("--date", type=date.fromisoformat, help="Optional reproducible anchor date (YYYY-MM-DD).")
    parser.add_argument("--output", type=Path, default=Path("data/demo-snapshots"))
    args = parser.parse_args()
    try:
        anchor = args.date or datetime.now(ZoneInfo(args.timezone)).date()
        payloads = snapshots(anchor, args.timezone)
        updated = snapshots(anchor, args.timezone, updated=True)
        for slug in updated:
            advance_timestamp(updated[slug], payloads[slug])
        if args.action == "generate":
            args.output.mkdir(parents=True, exist_ok=True)
            for slug, payload in payloads.items():
                (args.output / f"{slug}.json").write_text(json.dumps(payload, indent=2) + "\n", encoding="utf-8")
            (args.output / "studio-updated.json").write_text(json.dumps(updated["studio"], indent=2) + "\n", encoding="utf-8")
            print(f"Generated fictional snapshots for {anchor} in {args.output}.")
            return
        check(os.getenv("APP_ENV") == "demo" and os.getenv("INITIAL_SOURCE_SLUG") == "studio",
              "Demo writes require APP_ENV=demo and INITIAL_SOURCE_SLUG=studio. Use the isolated demo stack.")
        tokens = {slug: os.environ[variable] for slug, _, _, _, variable in SOURCES}
        client = ApiClient(args.base_url)
        check(client.request("GET", "/api/health").get("ok"), "API health check failed.")
        client.request("POST", "/api/auth/login", {"username": os.environ["ADMIN_USERNAME"], "password": os.environ["ADMIN_PASSWORD"]})
        if args.action in {"load", "verify"}:
            provision(client, tokens)
            upload(client, payloads, tokens)
        else:
            existing = {s["slug"] for s in client.request("GET", "/api/sources")}
            check(existing == {s[0] for s in SOURCES}, "Load the isolated demo first.")
            upload(client, {"studio": updated["studio"]}, tokens)
        if args.action == "verify":
            verify(client, args.base_url, payloads, updated, tokens)
    except (ApiError, OSError, ValueError, KeyError, RuntimeError, subprocess.CalledProcessError) as exc:
        parser.exit(1, f"Demo failed: {exc}\n")


if __name__ == "__main__":
    main()
