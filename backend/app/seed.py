import argparse
import json
from pathlib import Path
from typing import Any

from sqlalchemy import select

from app.config import get_settings
from app.db import Base, SessionLocal, engine
from app.main import ingest_snapshot, init_db
from app.models import Source


def load_json(path: Path) -> dict[str, Any]:
    with path.open("r", encoding="utf-8") as handle:
        return json.load(handle)


def main() -> None:
    parser = argparse.ArgumentParser(description="Import a Calendar Hub snapshot JSON file.")
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--source", default=None, help="Source slug. Defaults to INITIAL_SOURCE_SLUG.")
    args = parser.parse_args()

    settings = get_settings()
    Base.metadata.create_all(bind=engine)
    init_db(settings)
    source_slug = args.source or settings.initial_source_slug
    payload = load_json(args.snapshot)

    with SessionLocal() as db:
        source = db.scalar(select(Source).where(Source.slug == source_slug))
        if not source:
            raise SystemExit(f"Source not found: {source_slug}")
        result = ingest_snapshot(
            source_slug=source_slug,
            payload=payload,
            authorization=f"Bearer {settings.initial_source_upload_token}",
            db=db,
        )
    print(f"Imported {result['acceptedEvents']} events into {source_slug}.")


if __name__ == "__main__":
    main()

