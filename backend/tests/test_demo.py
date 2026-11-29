import unittest
from datetime import date, timedelta

from app.demo import snapshots
from app.normalizer import normalize_events, parse_dt


class DemoDatasetTests(unittest.TestCase):
    def test_relative_dates_across_month_and_dst_boundaries(self):
        for anchor in (date(2026, 1, 31), date(2026, 3, 29), date(2026, 10, 25), date(2026, 12, 31)):
            with self.subTest(anchor=anchor):
                payloads = snapshots(anchor)
                self.assertEqual(len(normalize_events(payloads["studio"])), 16)
                clients = normalize_events(payloads["client-projects"])
                self.assertEqual(len(clients), 17)
                self.assertEqual(sum(event["is_all_day"] for event in clients), 1)
                studio = normalize_events(payloads["studio"])
                self.assertEqual({event["starts_at"].date() for event in studio},
                                 {anchor + timedelta(days=n) for n in range(-1, 7)})
                self.assertTrue(all(event["starts_at"].hour in {9, 10} for event in studio))

    def test_update_preserves_identity_and_replaces_one_event(self):
        anchor = date(2026, 11, 29)
        baseline = snapshots(anchor)
        updated = snapshots(anchor, updated=True)
        original = {event["source_event_id"]: event for event in normalize_events(baseline["studio"])}
        changed = {event["source_event_id"]: event for event in normalize_events(updated["studio"])}
        key = f"studio-{anchor}-standup"
        self.assertEqual(changed[key]["starts_at"] - original[key]["starts_at"], timedelta(minutes=30))
        self.assertNotIn(f"studio-{anchor}-focus", changed)
        self.assertIn(f"studio-{anchor}-handoff", changed)
        self.assertEqual(len(changed), len(original))
        self.assertEqual(baseline["client-projects"]["events"], updated["client-projects"]["events"])

    def test_dst_offsets_follow_each_event_date(self):
        payload = snapshots(date(2026, 3, 29))["studio"]
        events = {event["id"]: event for event in payload["events"]}
        self.assertEqual(parse_dt(events["studio-2026-03-28-standup"]["start"]).utcoffset(), timedelta(hours=1))
        self.assertEqual(parse_dt(events["studio-2026-03-29-standup"]["start"]).utcoffset(), timedelta(hours=2))


if __name__ == "__main__":
    unittest.main()
