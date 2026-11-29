from datetime import datetime, timedelta, timezone
from typing import Annotated, Any

from fastapi import Depends, FastAPI, Header, HTTPException, Request, Response, status
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.orm import Session, joinedload

from app.config import Settings, get_settings
from app.db import Base, engine, get_db
from app.models import Event, LatestSnapshot, Source
from app.normalizer import normalize_events, snapshot_generated_at, snapshot_window, source_type, validate_snapshot_json
from app.security import clear_session_cookie, hash_token, require_user, set_session_cookie, verify_token

app = FastAPI(title="Calendar Hub")
MAX_EVENTS_PER_SNAPSHOT = 10000
MAX_CONTENT_LENGTH_BYTES = 12 * 1024 * 1024


class LoginRequest(BaseModel):
    username: str
    password: str


class SourceUpdate(BaseModel):
    displayName: str | None = None
    color: str | None = None
    enabled: bool | None = None
    uploadToken: str | None = None


class SourceCreate(BaseModel):
    slug: str
    sourceType: str = "google-calendar"
    displayName: str
    color: str = "#2563eb"
    uploadToken: str


def init_db(settings: Settings) -> None:
    Base.metadata.create_all(bind=engine)
    with Session(engine) as db:
        source = db.scalar(select(Source).where(Source.slug == settings.initial_source_slug))
        token_hash = hash_token(settings.initial_source_upload_token)
        if not source:
            source = Source(
                slug=settings.initial_source_slug,
                source_type="outlook-web",
                display_name=settings.initial_source_display_name,
                color=settings.initial_source_color,
                upload_token_hash=token_hash,
            )
            db.add(source)
        else:
            source.display_name = source.display_name or settings.initial_source_display_name
            source.color = source.color or settings.initial_source_color
            # Environment configuration bootstraps a new source only. A token
            # rotated through Settings must survive every subsequent restart.
        db.commit()


@app.on_event("startup")
def startup() -> None:
    init_db(get_settings())


@app.get("/api/health")
def health() -> dict[str, bool]:
    return {"ok": True}


@app.post("/api/auth/login")
def login(payload: LoginRequest, response: Response, settings: Settings = Depends(get_settings)) -> dict[str, str]:
    if payload.username != settings.admin_username or payload.password != settings.admin_password:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    set_session_cookie(response, payload.username, settings)
    return {"username": payload.username}


@app.post("/api/auth/logout")
def logout(response: Response) -> dict[str, bool]:
    clear_session_cookie(response)
    return {"ok": True}


@app.get("/api/auth/me")
def me(username: Annotated[str, Depends(require_user)]) -> dict[str, str]:
    return {"username": username}


@app.get("/api/sources")
def list_sources(
    _: Annotated[str, Depends(require_user)],
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    sources = db.scalars(select(Source).order_by(Source.display_name)).all()
    return [
        {
            "slug": source.slug,
            "sourceType": source.source_type,
            "displayName": source.display_name,
            "color": source.color,
            "enabled": source.enabled,
            "lastSuccessAt": source.last_success_at,
            "lastEventCount": source.last_event_count,
        }
        for source in sources
    ]


@app.patch("/api/sources/{source_slug}")
def update_source(
    source_slug: str,
    payload: SourceUpdate,
    _: Annotated[str, Depends(require_user)],
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    source = db.scalar(select(Source).where(Source.slug == source_slug))
    if not source:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Source not found")
    if payload.displayName is not None:
        source.display_name = payload.displayName
    if payload.color is not None:
        source.color = payload.color
    if payload.enabled is not None:
        source.enabled = payload.enabled
    if payload.uploadToken is not None and payload.uploadToken.strip():
        source.upload_token_hash = hash_token(payload.uploadToken.strip())
    db.commit()
    return {"ok": True}


@app.post("/api/sources")
def create_source(
    payload: SourceCreate,
    _: Annotated[str, Depends(require_user)],
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    slug = payload.slug.strip()
    display_name = payload.displayName.strip()
    upload_token = payload.uploadToken.strip()
    if not slug or not display_name or not upload_token:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Slug, display name, and upload token are required")
    existing = db.scalar(select(Source).where(Source.slug == slug))
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Source slug already exists")
    source = Source(
        slug=slug,
        source_type=payload.sourceType.strip() or "google-calendar",
        display_name=display_name,
        color=payload.color or "#2563eb",
        upload_token_hash=hash_token(upload_token),
    )
    db.add(source)
    db.commit()
    return {
        "ok": True,
        "slug": source.slug,
        "sourceType": source.source_type,
        "displayName": source.display_name,
        "color": source.color,
        "enabled": source.enabled,
    }


@app.get("/api/events")
def list_events(
    _: Annotated[str, Depends(require_user)],
    start: datetime | None = None,
    end: datetime | None = None,
    db: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    now = datetime.now(timezone.utc)
    start = start or now.replace(hour=0, minute=0, second=0, microsecond=0)
    end = end or (start + timedelta(days=7))
    query = (
        select(Event)
        .join(Event.source)
        .options(joinedload(Event.source))
        .where(Source.enabled.is_(True), Event.ends_at >= start, Event.starts_at <= end)
        .order_by(Event.starts_at, Event.ends_at)
    )
    events = db.scalars(query).all()
    return [
        {
            "id": event.id,
            "sourceSlug": event.source.slug,
            "sourceDisplayName": event.source.display_name,
            "sourceColor": event.source.color,
            "title": event.title,
            "description": event.description,
            "location": event.location,
            "joinUrl": event.join_url,
            "organizerName": event.organizer_name,
            "startsAt": event.starts_at,
            "endsAt": event.ends_at,
            "isAllDay": event.is_all_day,
            "status": event.status,
        }
        for event in events
    ]


def bearer_token(authorization: str | None) -> str | None:
    if not authorization:
        return None
    prefix = "Bearer "
    if not authorization.startswith(prefix):
        return None
    return authorization[len(prefix) :].strip()


@app.post("/api/sources/{source_slug}/snapshots")
def ingest_snapshot(
    source_slug: str,
    payload: dict[str, Any],
    request: Request,
    authorization: Annotated[str | None, Header()] = None,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    source = db.scalar(select(Source).where(Source.slug == source_slug).with_for_update())
    token = bearer_token(authorization)
    if not source or not token or not verify_token(token, source.upload_token_hash):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid upload token")

    content_length = request.headers.get("content-length")
    if content_length:
        try:
            content_size = int(content_length)
        except ValueError:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Content-Length header")
        if content_size > MAX_CONTENT_LENGTH_BYTES:
            raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Snapshot payload too large")

    raw_events = payload.get("events")
    if not isinstance(raw_events, list):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Snapshot events must be an array")
    if len(raw_events) > MAX_EVENTS_PER_SNAPSHOT:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="Too many events in snapshot")

    try:
        if type(payload.get("schemaVersion", 1)) is not int or payload.get("schemaVersion", 1) != 1:
            raise ValueError("Unsupported snapshot schemaVersion")
        validate_snapshot_json(payload)
        window_start, window_end = snapshot_window(payload)
        generated_at = snapshot_generated_at(payload)
        kind = source_type(payload)
        normalized = normalize_events(payload)
    except (ValueError, OverflowError) as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from None

    latest = db.scalar(select(LatestSnapshot).where(LatestSnapshot.source_id == source.id))
    result = {
        "ok": True, "sourceSlug": source.slug, "acceptedEvents": len(normalized),
        "windowStart": window_start, "windowEnd": window_end,
    }
    # Locking the parent source serializes concurrent uploads, including the
    # first upload where a latest_snapshots row does not yet exist.
    if latest and latest.generated_at:
        if generated_at < latest.generated_at:
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Snapshot is older than the latest accepted snapshot")
        if generated_at == latest.generated_at:
            if payload == latest.payload:
                return result
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Snapshot timestamp already belongs to different content")
    if not latest:
        latest = LatestSnapshot(source_id=source.id, payload=payload)
        db.add(latest)
    latest.payload = payload
    latest.generated_at = generated_at
    latest.window_start = window_start
    latest.window_end = window_end

    source.source_type = kind
    source.last_snapshot_at = generated_at
    source.last_success_at = datetime.now(timezone.utc)
    source.last_event_count = len(normalized)

    # Source snapshots are authoritative for the active view.
    # Replace all active events for this source on each successful ingest to
    # avoid stale meetings when source window definitions change.
    db.execute(delete(Event).where(Event.source_id == source.id))

    for event in normalized:
        db.add(Event(source_id=source.id, **event))
    db.commit()

    return result
