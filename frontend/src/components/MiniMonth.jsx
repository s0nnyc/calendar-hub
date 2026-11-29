import { ChevronLeft, ChevronRight } from "lucide-react";
import { startOfDay, addDays, monthTitle, dayLabel, formatDayNumber, calendarDayNumber } from "../lib/dates.js";

export default function MiniMonth({ anchor, onSelectDay, onShiftMonth }) {
  const monthStart = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const monthEnd = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  const gridStart = new Date(monthStart);
  const offset = (gridStart.getDay() + 6) % 7;
  gridStart.setDate(gridStart.getDate() - offset);
  const gridEnd = new Date(monthEnd);
  const tail = (7 - ((gridEnd.getDay() + 6) % 7) - 1 + 7) % 7;
  gridEnd.setDate(gridEnd.getDate() + tail);
  const today = startOfDay(new Date());
  const daysInGrid = (calendarDayNumber(gridEnd) - calendarDayNumber(gridStart)) + 1;
  const cells = Array.from({ length: daysInGrid }, (_, index) => addDays(gridStart, index));

  return (
    <section className="mini-month">
      <div className="mini-month-header">
        <button className="icon-button ghost mini-nav" onClick={() => onShiftMonth(-1)} title="Previous month">
          <ChevronLeft size={16} />
        </button>
        <h3>{monthTitle(anchor)}</h3>
        <button className="icon-button ghost mini-nav" onClick={() => onShiftMonth(1)} title="Next month">
          <ChevronRight size={16} />
        </button>
      </div>
      <div className="mini-week-labels">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((label) => <span key={label}>{label}</span>)}
      </div>
      <div className="mini-grid">
        {cells.map((cell) => {
          const isCurrentMonth = cell.getMonth() === anchor.getMonth();
          const isAnchor = startOfDay(cell).getTime() === startOfDay(anchor).getTime();
          const isToday = startOfDay(cell).getTime() === today.getTime();
          return (
            <button
              key={cell.toISOString()}
              className={`mini-cell ${isCurrentMonth ? "" : "outside"} ${isAnchor ? "active" : ""} ${isToday ? "today" : ""}`}
              onClick={() => onSelectDay(startOfDay(cell))}
              title={dayLabel(cell)}
            >
              {formatDayNumber(cell)}
            </button>
          );
        })}
      </div>
    </section>
  );
}
