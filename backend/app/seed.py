"""Import snapshots through the same authenticated HTTP API used by adapters."""

import argparse
import json
import os
from pathlib import Path
from urllib.parse import quote

from app.api_client import ApiClient, ApiError


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--source", default=os.getenv("INITIAL_SOURCE_SLUG", "work-outlook"))
    parser.add_argument("--base-url", default="http://localhost:8000")
    parser.add_argument("--token-env", help="Environment variable containing this source's upload token.")
    args = parser.parse_args()

    initial_slug = os.getenv("INITIAL_SOURCE_SLUG", "work-outlook")
    if args.source != initial_slug and not args.token_env:
        parser.error("Other sources require --token-env with their own token variable.")
    token = os.getenv(args.token_env or "INITIAL_SOURCE_UPLOAD_TOKEN", "")
    if not token:
        parser.error("The upload token environment variable is empty or missing.")
    try:
        payload = json.loads(args.snapshot.read_text(encoding="utf-8"))
        result = ApiClient(args.base_url).request(
            "POST", f"/api/sources/{quote(args.source, safe='')}/snapshots", payload, token=token
        )
    except (OSError, ValueError, ApiError) as exc:
        parser.exit(1, f"Import failed: {exc}\n")
    print(f"Imported {result['acceptedEvents']} events into {args.source}.")


if __name__ == "__main__":
    main()

