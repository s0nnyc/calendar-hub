import { startOfDay, addDays, timeLabel } from "../lib/dates.js";
import { eventColorStyle } from "../lib/colors.js";
import { layoutTimedEvents } from "../lib/eventLayout.js";
const TIMELINE_RESERVED_CHROME_PX = 290;

export default function DayView({ date, events, onSelect, selectedId, visibleStartHour, visibleEndHour, viewportHeight }) {
  const dayStart = startOfDay(date);
  const dayEnd = addDays(dayStart, 1);
  const visibleStartMin = visibleStartHour * 60;
  const visibleEndMin = visibleEndHour * 60;
  const dayEvents = events.filter((event) => {
    const starts = new Date(event.startsAt);
    const ends = new Date(event.endsAt);
    return ends > dayStart && starts < dayEnd;
  });
  const allDayEvents = dayEvents.filter((event) => event.isAllDay);
  const timedEvents = dayEvents.filter((event) => !event.isAllDay);
  const laidOutTimedEvents = layoutTimedEvents(dayStart, dayEnd, timedEvents);
  const visibleHours = visibleEndHour - visibleStartHour;
  const targetTimelineHeight = Math.max(520, viewportHeight - TIMELINE_RESERVED_CHROME_PX);
  const pxPerHour = targetTimelineHeight / Math.max(1, visibleHours);
  const hourSlots = Array.from({ length: visibleHours }, (_, index) => visibleStartHour + index);
  const totalHeight = (visibleEndHour - visibleStartHour) * pxPerHour;

  return (
    <section className="day-view">
      <div className="all-day-strip">
        {allDayEvents.length ? allDayEvents.map((event) => (
          <button key={event.id} className="all-day-item" style={eventColorStyle(event)} onClick={() => onSelect(event)}>
            <span>{event.title}</span>
          </button>
        )) : <span className="muted-small">No all-day events</span>}
      </div>
      <div className="timeline-wrap">
        <div className="timeline-hours">
          {hourSlots.map((hour, index) => (
            <div className="hour-label" key={hour} style={{ height: `${pxPerHour}px` }}>
              {hour.toString().padStart(2, "0")}:00
            </div>
          ))}
        </div>
        <div className="timeline-grid" style={{ height: `${totalHeight}px` }}>
          {hourSlots.map((hour, index) => (
            <div className="hour-line" key={hour} style={{ top: `${index * pxPerHour}px` }} />
          ))}
          <div className="hour-line" style={{ top: `${totalHeight - 1}px` }} />
          {laidOutTimedEvents.map((entry) => {
            const event = entry.event;
            const clippedStartMin = Math.max(entry.startMin, visibleStartMin);
            const clippedEndMin = Math.min(entry.visualEndMin, visibleEndMin);
            if (clippedEndMin <= visibleStartMin || clippedStartMin >= visibleEndMin || clippedEndMin <= clippedStartMin) {
              return null;
            }
            const top = ((clippedStartMin - visibleStartMin) / 60) * pxPerHour;
            const durationMinutes = Math.max(20, clippedEndMin - clippedStartMin);
            const height = Math.max(30, (durationMinutes / 60) * pxPerHour);
            const colCount = Math.max(1, entry.columnsInGroup);
            const col = entry.column;
            const gutterPx = 4;
            const widthCalc = `calc((100% - ${(colCount - 1) * gutterPx}px) / ${colCount})`;
            const leftCalc = `calc(${col} * (${widthCalc} + ${gutterPx}px) + 4px)`;
            return (
              <button
                key={event.id}
                className={`timeline-event ${selectedId === event.id ? "selected" : ""}`}
                style={{
                  top: `${top}px`,
                  height: `${height}px`,
                  width: widthCalc,
                  left: leftCalc,
                  ...eventColorStyle(event)
                }}
                aria-pressed={selectedId === event.id}
                onClick={() => onSelect(event)}
              >
                <span className="timeline-event-head">
                  <span className="timeline-event-title">{event.title}</span>
                  <span className="timeline-event-time">{timeLabel(event.startsAt)}</span>
                </span>
              </button>
            );
          })}
          {laidOutTimedEvents.length === 0 ? <p className="empty timeline-empty">No timed events.</p> : null}
        </div>
      </div>
    </section>
  );
}
