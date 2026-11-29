import hashlib
import json
import math
import re
from datetime import datetime, timezone
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError


def validate_snapshot_json(payload: dict[str, Any]) -> None:
    """Reject JSON values PostgreSQL JSONB cannot retain, including extra fields."""
    pending: list[Any] = [payload]
    while pending:
        value = pending.pop()
        if isinstance(value, dict):
            pending.extend(value.keys())
            pending.extend(value.values())
        elif isinstance(value, list):
            pending.extend(value)
        elif isinstance(value, str):
            if "\x00" in value:
                raise ValueError("Snapshot text must not contain null characters")
            try:
                value.encode("utf-8")
            except UnicodeEncodeError:
                raise ValueError("Snapshot text must contain valid Unicode") from None
        elif isinstance(value, float) and not math.isfinite(value):
            raise ValueError("Snapshot numbers must be finite")


def first_present(*values: Any) -> Any:
    for value in values:
        if value is not None and value != "":
            return value
    return None


def parse_dt(value: Any, timezone_name: str | None = None) -> datetime | None:
    if not value:
        return None
    if isinstance(value, dict):
        timezone_name = value.get("timeZone") or value.get("timezone") or timezone_name
        value = first_present(value.get("dateTime"), value.get("datetime"), value.get("date"))
        if not value:
            return None
    if isinstance(value, datetime):
        parsed = value
    else:
        if not isinstance(value, str):
            return None
        try:
            parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        except ValueError:
            return None
    zone = timezone.utc
    if timezone_name:
        if not isinstance(timezone_name, str):
            raise ValueError("Timezone must be an IANA timezone name")
        try:
            zone = ZoneInfo(timezone_name)
        except (ZoneInfoNotFoundError, ValueError):
            raise ValueError("Unknown IANA timezone") from None
    if parsed.tzinfo is None:
        local = parsed.replace(tzinfo=zone)
        # Wall-clock times in DST gaps do not exist. Repeated fall-back times
        # need an explicit UTC offset rather than silently choosing an occurrence.
        roundtrip = local.astimezone(timezone.utc).astimezone(zone).replace(tzinfo=None)
        if roundtrip != parsed:
            raise ValueError("Local time does not exist; supply a valid time with UTC offset")
        if local.utcoffset() != parsed.replace(tzinfo=zone, fold=1).utcoffset():
            raise ValueError("Local time is ambiguous; supply an explicit UTC offset")
        return local
    return parsed


def snapshot_window(payload: dict[str, Any]) -> tuple[datetime | None, datetime | None]:
    window = first_present(payload.get("window"), payload.get("syncWindow"))
    if window is None:
        return None, None
    if not isinstance(window, dict):
        raise ValueError("Snapshot window must be an object")
    start, end = parse_dt(window.get("start")), parse_dt(window.get("end"))
    if not start or not end or start >= end:
        raise ValueError("Snapshot window must contain valid start and end timestamps, with end after start")
    return start, end


def snapshot_generated_at(payload: dict[str, Any]) -> datetime:
    value = payload.get("generatedAt") or payload.get("receivedAt")
    if not isinstance(value, str):
        raise ValueError("Snapshot generatedAt is required")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        raise ValueError("Snapshot generatedAt must be a valid timestamp with UTC offset") from None
    if parsed.tzinfo is None:
        raise ValueError("Snapshot generatedAt must include a UTC offset")
    return parsed.astimezone(timezone.utc)


def source_type(payload: dict[str, Any]) -> str:
    source = payload.get("source")
    if isinstance(source, dict):
        source = source.get("type")
    if source is None:
        return "outlook-web"
    if not isinstance(source, str) or not source.strip() or len(source) > 80:
        raise ValueError("Snapshot source type must be a nonempty string of at most 80 characters")
    return source


def event_identity(raw: dict[str, Any]) -> str:
    for key in ("sourceEventKey", "key", "id", "uid", "iCalUId", "iCalUID"):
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
    for key in ("subject", "summary", "title", "Subject", "description", "bodyPreview", "body",
                "joinUrl", "join_url", "onlineMeetingUrl", "hangoutLink", "webLink", "htmlLink",
                "timezone", "timeZone", "sourceEventKey", "key", "id", "uid", "iCalUId", "iCalUID",
                "status", "freeBusyType"):
        if raw.get(key) is not None and not isinstance(raw[key], str):
            raise ValueError(f"Event {key} must be text")
    for key in ("isAllDay", "IsAllDay", "isCancelled", "IsCancelled"):
        if raw.get(key) is not None and not isinstance(raw[key], bool):
            raise ValueError(f"Event {key} must be a boolean")
    conference = raw.get("conferenceData")
    if conference is not None:
        if not isinstance(conference, dict) or not isinstance(conference.get("entryPoints", []), list):
            raise ValueError("Event conferenceData must contain an entryPoints array")
        if any(not isinstance(entry, dict) for entry in conference.get("entryPoints", [])):
            raise ValueError("Event conference entry points must be objects")
    if is_cancelled(raw) or is_declined(raw):
        return None

    tz_name = event_timezone(raw)
    starts_at = parse_dt(raw.get("start") or raw.get("Start"), tz_name)
    ends_at = parse_dt(raw.get("end") or raw.get("End"), tz_name)
    if not starts_at or not ends_at or ends_at.astimezone(timezone.utc) <= starts_at.astimezone(timezone.utc):
        raise ValueError("Active events must have valid start and end timestamps, with end after start")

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

    event = {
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
        "timezone": tz_name,
        "is_all_day": bool(raw.get("isAllDay") or raw.get("IsAllDay") or is_google_all_day),
        "status": raw.get("status") or raw.get("freeBusyType"),
        "raw_fingerprint": stable_fingerprint(raw),
    }
    limits = {"source_event_id": 512, "source_uid": 512, "title": 500,
              "location": 500, "organizer_name": 300, "timezone": 120, "status": 80}
    for key in (*limits, "description", "join_url"):
        value = event[key]
        if value is not None and (not isinstance(value, str) or "\x00" in value):
            raise ValueError(f"Event {key} must be text without null characters")
        if value is not None and key in limits and len(value) > limits[key]:
            raise ValueError(f"Event {key} exceeds {limits[key]} characters")
    return event


def normalize_events(payload: dict[str, Any]) -> list[dict[str, Any]]:
    events = payload.get("events")
    if not isinstance(events, list):
        raise ValueError("Snapshot events must be an array")
    normalized: list[dict[str, Any]] = []
    seen: set[str] = set()
    for index, raw in enumerate(events):
        if not isinstance(raw, dict):
            raise ValueError(f"Event at index {index} must be an object")
        try:
            event = normalize_event(raw)
        except ValueError as exc:
            raise ValueError(f"Event at index {index}: {exc}") from None
        if event:
            identity = event["source_event_id"]
            if identity in seen:
                raise ValueError(f"Duplicate event identifier at index {index}")
            seen.add(identity)
            normalized.append(event)
    return normalized
