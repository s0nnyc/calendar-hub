import unittest
from datetime import datetime, timedelta, timezone

from app.normalizer import normalize_events, parse_dt, snapshot_generated_at, snapshot_window, validate_snapshot_json


def event(**changes):
    return {"id": "one", "subject": "Example", "start": "2026-11-29T09:00:00Z",
            "end": "2026-11-29T10:00:00Z", **changes}


class NormalizerRegressionTests(unittest.TestCase):
    def test_local_times_honor_event_and_nested_timezones(self):
        winter = parse_dt({"dateTime": "2026-11-29T09:00:00", "timeZone": "Europe/Bratislava"})
        summer = parse_dt("2026-07-29T09:00:00", "Europe/Bratislava")
        self.assertEqual(winter.astimezone(timezone.utc).hour, 8)
        self.assertEqual(summer.astimezone(timezone.utc).hour, 7)
        result = normalize_events({"events": [event(start="2026-11-29T09:00:00", end="2026-11-29T10:00:00", timezone="Europe/Bratislava")]})[0]
        self.assertEqual(result["starts_at"].utcoffset(), timedelta(hours=1))

    def test_explicit_offsets_win_and_legacy_unspecified_zone_is_utc(self):
        self.assertEqual(parse_dt("2026-11-29T09:00:00+03:00", "Europe/Bratislava").utcoffset(), timedelta(hours=3))
        self.assertEqual(parse_dt("2026-11-29T09:00:00").utcoffset(), timedelta(0))

    def test_dst_gaps_and_ambiguous_times_require_explicit_offsets(self):
        for text in ("2026-03-29T02:30:00", "2026-10-25T02:30:00"):
            with self.subTest(text=text), self.assertRaises(ValueError):
                parse_dt(text, "Europe/Bratislava")
        self.assertIsNotNone(parse_dt("2026-10-25T02:30:00+01:00", "Europe/Bratislava"))
        with self.assertRaises(ValueError):
            parse_dt("2026-11-29T09:00:00", "Not/AZone")

    def test_rejects_duplicate_ids_but_keeps_recurring_instances(self):
        with self.assertRaisesRegex(ValueError, "Duplicate"):
            normalize_events({"events": [event(), event(subject="Conflicting copy")]})
        instances = normalize_events({"events": [event(id="instance-a", uid="series"), event(id="instance-b", uid="series")]})
        self.assertEqual(len(instances), 2)

    def test_rejects_malformed_event_shapes_and_dates(self):
        cases = [None, [], event(description={}), event(subject=[]), event(start={}),
                 event(end="2026-11-29T08:00:00Z"), event(subject="x" * 501),
                 event(conferenceData={"entryPoints": 3}), event(isAllDay="false")]
        for raw in cases:
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                normalize_events({"events": [raw]})

    def test_window_is_optional_but_must_be_valid_when_present(self):
        self.assertEqual(snapshot_window({}), (None, None))
        for window in ("invalid", [], {}, {"start": "bad", "end": "bad"},
                       {"start": "2026-12-01T00:00:00Z", "end": "2026-11-01T00:00:00Z"}):
            with self.subTest(window=window), self.assertRaises(ValueError):
                snapshot_window({"window": window})

    def test_snapshot_timestamp_is_required_and_offset_aware(self):
        for payload in ({}, {"generatedAt": "bad"}, {"generatedAt": "2026-11-29T09:00:00"}):
            with self.subTest(payload=payload), self.assertRaises(ValueError):
                snapshot_generated_at(payload)
        self.assertEqual(snapshot_generated_at({"generatedAt": "2026-11-29T09:00:00+01:00"}),
                         datetime(2026, 11, 29, 8, tzinfo=timezone.utc))
        self.assertEqual(snapshot_generated_at({"receivedAt": "2026-11-29T08:00:00Z"}).hour, 8)

    def test_rejects_non_jsonb_values_in_unrecognized_fields(self):
        for value in ("\x00", "\ud800", float("nan"), float("inf")):
            with self.subTest(value=repr(value)), self.assertRaises(ValueError):
                validate_snapshot_json({"extra": [{"nested": value}]})
