import assert from "node:assert/strict";
import { test } from "node:test";
import { addDays, calendarDayNumber, shiftMonth } from "../src/lib/dates.js";
import { layoutTimedEvents } from "../src/lib/eventLayout.js";

process.env.TZ = "Europe/Bratislava";

test("calendar days keep midnight across 23-hour and 25-hour DST days", () => {
  for (const [month, day, hours] of [[2, 29, 23], [9, 25, 25]]) {
    const start = new Date(2026, month, day);
    const end = addDays(start, 1);
    assert.equal(end.getDate(), day + 1);
    assert.equal(end.getHours(), 0);
    assert.equal((end - start) / 3600000, hours);
    assert.equal(calendarDayNumber(end) - calendarDayNumber(start), 1);
    assert.equal(addDays(end, -1).getTime(), start.getTime());
  }
});

test("month navigation clamps the day instead of skipping a short month", () => {
  const february = shiftMonth(new Date(2026, 0, 31), 1);
  assert.equal(february.getMonth(), 1);
  assert.equal(february.getDate(), 28);
  assert.equal(shiftMonth(new Date(2024, 2, 31), -1).getDate(), 29);
});

test("timeline uses wall-clock hours on DST transition days", () => {
  for (const [month, day] of [[2, 29], [9, 25]]) {
    const start = new Date(2026, month, day);
    const end = addDays(start, 1);
    const event = { startsAt: new Date(2026, month, day, 9).toISOString(),
      endsAt: new Date(2026, month, day, 10).toISOString() };
    const [entry] = layoutTimedEvents(start, end, [event]);
    assert.equal(entry.startMin, 9 * 60);
    assert.equal(entry.endMin, 10 * 60);
  }
});
