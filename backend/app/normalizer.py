import hashlib
import json
import re
from datetime import datetime, timezone
from typing import Any


def first_present(*values: Any) -> Any:
    for value in values:
        if value is not None and value != "":
            return value
    return None


def parse_dt(value: Any) -> datetime | None:
    if not value:
        return None
    if isinstance(value, dict):
        value = first_present(value.get("dateTime"), value.get("datetime"), value.get("date"))
        if not value:
            return None
    if isinstance(value, datetime):
        return value
    text = str(value)
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        parsed = datetime.fromisoformat(text)
    except ValueError:
        return None
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed


def snapshot_window(payload: dict[str, Any]) -> tuple[datetime | None, datetime | None]:
    window = payload.get("window") or payload.get("syncWindow") or {}
    return parse_dt(window.get("start")), parse_dt(window.get("end"))


def snapshot_generated_at(payload: dict[str, Any]) -> datetime | None:
    return parse_dt(payload.get("generatedAt") or payload.get("receivedAt"))


def source_type(payload: dict[str, Any]) -> str:
    source = payload.get("source")
    if isinstance(source, dict):
        return str(source.get("type") or "outlook-web")
    return str(source or "outlook-web")


def event_identity(raw: dict[str, Any]) -> str:
    for key in ("sourceEventKey", "key", "uid", "id", "iCalUId"):
        value = raw.get(key)
        if value:
            return str(value)
    return hashlib.sha256(json.dumps(raw, sort_keys=True, default=str).encode("utf-8")).hexdigest()


def is_declined(raw: dict[str, Any]) -> bool:
    values = [
        raw.get("responseStatus"),
        raw.get("responseType"),
        raw.get("myResponseType"),
        raw.get("MyResponseType"),
        (raw.get("self") or {}).get("responseStatus") if isinstance(raw.get("self"), dict) else None,
    ]
    return any(str(value).lower() in {"declined", "decline"} for value in values if value is not None)


def is_cancelled(raw: dict[str, Any]) -> bool:
    return bool(raw.get("isCancelled") or raw.get("IsCancelled") or str(raw.get("status", "")).lower() == "cancelled")


def organizer_name(raw: dict[str, Any]) -> str | None:
    organizer = raw.get("organizer") or raw.get("Organizer")
    if isinstance(organizer, str):
        return organizer
    if isinstance(organizer, dict):
        email = organizer.get("emailAddress") if isinstance(organizer.get("emailAddress"), dict) else None
        return organizer.get("name") or organizer.get("displayName") or (email or {}).get("name") or organizer.get("email")
    return None


def location_text(raw: dict[str, Any]) -> str | None:
    location = raw.get("location") or raw.get("Location")
    if isinstance(location, str):
        return location
    if isinstance(location, dict):
        return location.get("displayName") or location.get("DisplayName") or location.get("name")
    return None


def google_join_url(raw: dict[str, Any]) -> str | None:
    for candidate in (raw.get("hangoutLink"),):
        if candidate:
            return str(candidate)

    conference_data = raw.get("conferenceData")
    if isinstance(conference_data, dict):
        for entry_point in conference_data.get("entryPoints") or []:
            if not isinstance(entry_point, dict):
                continue
            uri = entry_point.get("uri")
            if uri:
                return str(uri)
    if raw.get("htmlLink"):
        return str(raw.get("htmlLink"))
    return None


def event_timezone(raw: dict[str, Any]) -> str | None:
    start_value = raw.get("start") or raw.get("Start")
    if isinstance(start_value, dict):
        return raw.get("timezone") or raw.get("timeZone") or start_value.get("timeZone")
    return raw.get("timezone") or raw.get("timeZone")


def find_join_url(raw: dict[str, Any]) -> str | None:
    candidates = [
        raw.get("joinUrl"),
        raw.get("join_url"),
        raw.get("onlineMeetingUrl"),
        google_join_url(raw),
        raw.get("webLink"),
        raw.get("htmlLink"),
    ]
    for candidate in candidates:
        if candidate:
            return str(candidate)
    haystack = "\n".join(str(raw.get(key) or "") for key in ("description", "body", "Body", "preview"))
    match = re.search(r"https://[^\s<>\"]+", haystack)
    return match.group(0) if match else None


def stable_fingerprint(raw: dict[str, Any]) -> str:
    scrubbed = {
        key: value
        for key, value in raw.items()
        if key.lower() not in {"attendees", "requiredattendees", "optionalattendees", "rawlabel"}
    }
    return hashlib.sha256(json.dumps(scrubbed, sort_keys=True, default=str).encode("utf-8")).hexdigest()


def normalize_event(raw: dict[str, Any]) -> dict[str, Any] | None:
    if is_cancelled(raw) or is_declined(raw):
        return None

    starts_at = parse_dt(raw.get("start") or raw.get("Start"))
    ends_at = parse_dt(raw.get("end") or raw.get("End"))
    if not starts_at or not ends_at:
        return None

    source_event_id = event_identity(raw)
    title = str(raw.get("subject") or raw.get("summary") or raw.get("title") or raw.get("Subject") or "(Untitled)")
    source_uid = raw.get("uid") or raw.get("iCalUId") or raw.get("iCalUID")
    dedupe_base = "|".join([str(source_uid or ""), starts_at.isoformat(), ends_at.isoformat(), title.strip().lower()])
    start_value = raw.get("start") or raw.get("Start")
    end_value = raw.get("end") or raw.get("End")
    is_google_all_day = (
        isinstance(start_value, dict)
        and isinstance(end_value, dict)
        and bool(start_value.get("date"))
        and bool(end_value.get("date"))
    )

    return {
        "source_event_id": source_event_id,
        "source_uid": str(source_uid) if source_uid else None,
        "dedupe_key": hashlib.sha256(dedupe_base.encode("utf-8")).hexdigest(),
        "title": title,
        "description": raw.get("description") or raw.get("bodyPreview") or raw.get("body"),
        "location": location_text(raw),
        "join_url": find_join_url(raw),
        "organizer_name": organizer_name(raw),
        "starts_at": starts_at,
        "ends_at": ends_at,
        "timezone": event_timezone(raw),
        "is_all_day": bool(raw.get("isAllDay") or raw.get("IsAllDay") or is_google_all_day),
        "status": raw.get("status") or raw.get("freeBusyType"),
        "raw_fingerprint": stable_fingerprint(raw),
    }


def normalize_events(payload: dict[str, Any]) -> list[dict[str, Any]]:
    events = payload.get("events") or []
    normalized: list[dict[str, Any]] = []
    for raw in events:
        if not isinstance(raw, dict):
            continue
        event = normalize_event(raw)
        if event:
            normalized.append(event)
    return normalized
