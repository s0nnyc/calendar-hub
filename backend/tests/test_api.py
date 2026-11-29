"""Regression checks against real PostgreSQL, in a new isolated schema per test.

Set TEST_DATABASE_URL to a disposable database whose name ends in _test.
"""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import os
import json
from threading import Barrier
import unittest
from unittest.mock import patch
from uuid import uuid4

from sqlalchemy import create_engine, select
from sqlalchemy.engine import make_url
from sqlalchemy.orm import Session
from sqlalchemy.schema import CreateSchema, DropSchema

TEST_URL = os.getenv("TEST_DATABASE_URL")


@unittest.skipUnless(TEST_URL, "Set TEST_DATABASE_URL to run PostgreSQL integration tests")
class SnapshotApiRegressionTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not make_url(TEST_URL).database.endswith("_test"):
            raise RuntimeError("Integration tests require a disposable database ending in _test")
        cls.env = patch.dict(os.environ, {
            "DATABASE_URL": TEST_URL, "APP_ENV": "test", "ADMIN_USERNAME": "test-admin",
            "ADMIN_PASSWORD": "test-password", "SESSION_SECRET": "test-session-secret",
            "INITIAL_SOURCE_SLUG": "test-source", "INITIAL_SOURCE_UPLOAD_TOKEN": "initial-test-token",
            "INITIAL_SOURCE_DISPLAY_NAME": "Test source", "APP_BASE_URL": "http://testserver",
        })
        cls.env.start()
        from app.config import get_settings
        get_settings.cache_clear()
        from app import main
        from app.db import Base, get_db
        from app.models import LatestSnapshot
        from fastapi.testclient import TestClient
        cls.main, cls.Base, cls.get_db = main, Base, staticmethod(get_db)
        cls.LatestSnapshot, cls.TestClient = LatestSnapshot, TestClient
        cls.settings = get_settings()
        cls.admin_engine = create_engine(TEST_URL)

    @classmethod
    def tearDownClass(cls):
        from app.config import get_settings
        cls.admin_engine.dispose()
        cls.env.stop()
        get_settings.cache_clear()

    def setUp(self):
        self.schema = "test_" + uuid4().hex
        with self.admin_engine.begin() as connection:
            connection.execute(CreateSchema(self.schema))
        self.engine = self.admin_engine.execution_options(schema_translate_map={None: self.schema})
        self.engine_patch = patch.object(self.main, "engine", self.engine)
        self.engine_patch.start()

        def database_session():
            with Session(self.engine) as session:
                yield session

        self.main.app.dependency_overrides[self.get_db] = database_session
        self.client = self.TestClient(self.main.app)
        self.client.__enter__()
        response = self.client.post("/api/auth/login", json={"username": "test-admin", "password": "test-password"})
        self.assertEqual(response.status_code, 200)
        self.timestamp = datetime(2030, 1, 1, tzinfo=timezone.utc)
        self.payload = {
            "schemaVersion": 1, "source": {"type": "outlook-web"},
            "generatedAt": self.timestamp.isoformat(),
            "window": {"start": "2030-01-01T00:00:00Z", "end": "2030-01-03T00:00:00Z"},
            "events": [{"id": "one", "subject": "Baseline", "start": "2030-01-01T09:00:00Z", "end": "2030-01-01T10:00:00Z"}],
        }

    def tearDown(self):
        self.client.__exit__(None, None, None)
        self.main.app.dependency_overrides.clear()
        self.engine_patch.stop()
        with self.admin_engine.begin() as connection:
            connection.execute(DropSchema(self.schema, cascade=True))

    def post(self, payload=None, token="initial-test-token", slug="test-source"):
        return self.client.post(f"/api/sources/{slug}/snapshots", content=json.dumps(payload or self.payload),
                                headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"})

    def events(self):
        response = self.client.get("/api/events", params={"start": "2029-12-31T00:00:00Z", "end": "2030-01-04T00:00:00Z"})
        self.assertEqual(response.status_code, 200)
        return response.json()

    def test_rotation_survives_application_startup(self):
        self.assertEqual(self.client.patch("/api/sources/test-source", json={"uploadToken": "rotated-test-token"}).status_code, 200)
        # Run the actual startup path again using the original env bootstrap token.
        self.main.startup()
        self.assertEqual(self.post(token="initial-test-token").status_code, 401)
        self.assertEqual(self.post(token="rotated-test-token").status_code, 200)

    def test_timezone_normalization_roundtrips_through_postgresql(self):
        payload = deepcopy(self.payload)
        payload["events"][0].update(start={"dateTime": "2030-01-01T09:00:00", "timeZone": "Europe/Bratislava"},
                                    end={"dateTime": "2030-01-01T10:00:00", "timeZone": "Europe/Bratislava"})
        self.assertEqual(self.post(payload).status_code, 200)
        self.assertEqual(datetime.fromisoformat(self.events()[0]["startsAt"]).astimezone(timezone.utc).hour, 8)

    def test_invalid_snapshots_leave_events_and_raw_snapshot_unchanged(self):
        self.assertEqual(self.post().status_code, 200)
        baseline = self.events()
        invalid = []
        for key, value in (("window", "bad"), ("window", []), ("window", {}), ("source", []),
                           ("generatedAt", "bad"), ("generatedAt", None), ("events", [None]), ("schemaVersion", 2),
                           ("extra", {"nested": "\x00"}), ("extra", "\ud800")):
            invalid.append({**self.payload, key: value})
        invalid.append({**self.payload, "events": self.payload["events"] * 2})
        for changes in ({"end": "bad"}, {"description": {}}, {"subject": "x" * 501},
                        {"conferenceData": {"entryPoints": 1}}, {"timezone": "Unknown/Zone"}):
            malformed = {**self.payload["events"][0], **changes, "id": "two"}
            invalid.append({**self.payload, "events": [self.payload["events"][0], malformed]})
        for payload in invalid:
            with self.subTest(payload=payload):
                response = self.post(payload)
                self.assertEqual(response.status_code, 400, response.text)
                self.assertEqual(self.events(), baseline)
                with Session(self.engine) as session:
                    self.assertEqual(session.scalar(select(self.LatestSnapshot)).payload, self.payload)

    def test_stale_snapshot_is_rejected(self):
        self.assertEqual(self.post().status_code, 200)
        baseline = self.events()
        stale = deepcopy(self.payload)
        stale["generatedAt"] = (self.timestamp - timedelta(seconds=1)).isoformat()
        stale["events"] = []
        self.assertEqual(self.post(stale).status_code, 409)
        self.assertEqual(self.events(), baseline)

    def test_replay_preserves_event_ids_and_equal_timestamp_conflicts(self):
        self.assertEqual(self.post().status_code, 200)
        baseline = self.events()
        self.assertEqual(self.post().status_code, 200)
        self.assertEqual(self.events(), baseline)
        conflict = {**self.payload, "events": []}
        self.assertEqual(self.post(conflict).status_code, 409)
        self.assertEqual(self.events(), baseline)

    def test_newer_empty_snapshot_removes_previous_events(self):
        self.assertEqual(self.post().status_code, 200)
        newer = {**self.payload, "generatedAt": (self.timestamp + timedelta(seconds=1)).isoformat(), "events": []}
        self.assertEqual(self.post(newer).status_code, 200)
        self.assertEqual(self.events(), [])

    def test_concurrent_first_uploads_keep_newest_snapshot(self):
        barrier = Barrier(2)

        def send(seconds):
            payload = deepcopy(self.payload)
            payload["generatedAt"] = (self.timestamp + timedelta(seconds=seconds)).isoformat()
            payload["events"][0]["subject"] = f"Version {seconds}"
            barrier.wait(timeout=5)
            return self.post(payload).status_code

        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(send, (1, 2)))
        self.assertTrue(all(code in (200, 409) for code in responses), responses)
        self.assertEqual(self.events()[0]["title"], "Version 2")
        with Session(self.engine) as session:
            self.assertEqual(len(session.scalars(select(self.LatestSnapshot)).all()), 1)
