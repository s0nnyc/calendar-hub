"""Start and manage an isolated, synthetic Calendar Hub demo. Requires Docker Compose v2."""

import argparse
import os
from pathlib import Path
import secrets
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[1]
ENV_FILE = ROOT / "data" / "demo.env"


def create_config() -> None:
    ENV_FILE.parent.mkdir(parents=True, exist_ok=True)
    # Exclusive creation preserves credentials on every later start.
    try:
        with ENV_FILE.open("x", encoding="utf-8") as handle:
            values = {
                "APP_ENV": "demo",
                "APP_BASE_URL": "http://localhost:5174",
                "ADMIN_USERNAME": "demo",
                "ADMIN_PASSWORD": secrets.token_urlsafe(18),
                "SESSION_SECRET": secrets.token_urlsafe(48),
                "POSTGRES_PASSWORD": secrets.token_urlsafe(32),
                "INITIAL_SOURCE_SLUG": "studio",
                "INITIAL_SOURCE_DISPLAY_NAME": "Studio",
                "INITIAL_SOURCE_COLOR": "#16a34a",
                "INITIAL_SOURCE_UPLOAD_TOKEN": secrets.token_urlsafe(32),
                "DEMO_CLIENT_UPLOAD_TOKEN": secrets.token_urlsafe(32),
            }
            handle.write("# Generated demo-only configuration. Do not commit.\n")
            handle.writelines(f"{key}={value}\n" for key, value in values.items())
    except FileExistsError:
        pass


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["start", "load", "update", "verify", "stop"])
    args = parser.parse_args()
    if not shutil.which("docker"):
        parser.exit(1, "Docker Compose v2 is required. Install/start Docker, then retry.\n")
    create_config()
    # An explicit file, project and environment prevent loading the private stack.
    # Ignore inherited deployment overrides too: use only this generated config.
    env = os.environ.copy()
    for key in ["POSTGRES_PASSWORD", "COMPOSE_FILE", "COMPOSE_PROJECT_NAME", "COMPOSE_PROFILES", "COMPOSE_ENV_FILES"]:
        env.pop(key, None)
    compose = ["docker", "compose", "--env-file", str(ENV_FILE), "-f", str(ROOT / "compose.demo.yml"), "-p", "calendar-hub-demo"]

    def run(*arguments: str) -> None:
        subprocess.run([*compose, *arguments], cwd=ROOT, env=env, check=True)

    try:
        if args.action == "stop":
            run("down")
            return
        if args.action == "start":
            run("up", "--build", "-d", "--wait", "--wait-timeout", "180")
        action = "load" if args.action == "start" else args.action
        run("exec", "-T", "backend", "python", "-m", "app.demo", action, "--base-url", "http://frontend")
    except subprocess.CalledProcessError as exc:
        parser.exit(exc.returncode, "Demo command failed. Inspect: docker compose --env-file data/demo.env -f compose.demo.yml -p calendar-hub-demo logs\n")
    print("Demo: http://localhost:5174")
    print("Login: ADMIN_USERNAME / ADMIN_PASSWORD in data/demo.env")


if __name__ == "__main__":
    main()
