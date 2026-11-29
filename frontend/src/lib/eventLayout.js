function minutesSinceStartOfDay(dateValue, dayStart) {
  const value = new Date(dateValue);
  if (value <= dayStart) return 0;
  if (value.getDate() !== dayStart.getDate() || value.getMonth() !== dayStart.getMonth()) return 1440;
  return value.getHours() * 60 + value.getMinutes();
}

export function layoutTimedEvents(dayStart, dayEnd, timedEvents) {
  const MIN_VISUAL_MINUTES = 30;
  const prepared = timedEvents.map((event, index) => {
    const startsAt = new Date(event.startsAt);
    const endsAt = new Date(event.endsAt);
    const clampedStart = startsAt < dayStart ? dayStart : startsAt;
    const clampedEnd = endsAt > dayEnd ? dayEnd : endsAt;
    const startMin = minutesSinceStartOfDay(clampedStart, dayStart);
    const endMin = Math.max(startMin + 15, minutesSinceStartOfDay(clampedEnd, dayStart));
    return {
      event,
      index,
      startMin,
      endMin,
      visualEndMin: Math.max(startMin + MIN_VISUAL_MINUTES, endMin),
      column: 0,
      columnsInGroup: 1
    };
  });

  prepared.sort((a, b) => (a.startMin - b.startMin) || (a.endMin - b.endMin));

  const active = [];
  let group = [];

  function finalizeGroup() {
    if (group.length === 0) {
      return;
    }
    const columnCount = Math.max(...group.map((entry) => entry.column + 1));
    for (const entry of group) {
      entry.columnsInGroup = columnCount;
    }
    group = [];
  }

  for (const entry of prepared) {
    for (let i = active.length - 1; i >= 0; i -= 1) {
      if (active[i].visualEndMin <= entry.startMin) {
        active.splice(i, 1);
      }
    }

    if (active.length === 0) {
      finalizeGroup();
    }

    const used = new Set(active.map((item) => item.column));
    let column = 0;
    while (used.has(column)) {
      column += 1;
    }

    entry.column = column;
    active.push(entry);
    group.push(entry);
  }

  finalizeGroup();
  return prepared;
}
