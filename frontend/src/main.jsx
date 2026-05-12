import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { CalendarDays, LogOut, Settings, CalendarRange, ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import "./styles.css";

const DAY_MS = 24 * 60 * 60 * 1000;
const AUTO_REFRESH_MS = 15000;
const TIMELINE_RESERVED_CHROME_PX = 290;

function startOfDay(date) {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  return next;
}

function addDays(date, days) {
  return new Date(date.getTime() + days * DAY_MS);
}

function iso(date) {
  return date.toISOString();
}

function timeLabel(value) {
  return new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function dayLabel(value) {
  return new Intl.DateTimeFormat(undefined, { weekday: "short", month: "short", day: "numeric" }).format(value);
}

function fullDayTitle(value) {
  return new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }).format(value);
}

function monthTitle(value) {
  return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(value);
}

function dateTimeLabel(value) {
  if (!value) {
    return "Never";
  }
  return new Date(value).toLocaleString();
}

function readableTextColor(backgroundColor) {
  const hex = String(backgroundColor || "").replace("#", "").trim();
  if (!/^[0-9a-f]{6}$/i.test(hex)) {
    return "#ffffff";
  }
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const luminance = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luminance > 0.58 ? "#111827" : "#ffffff";
}

function eventColorStyle(event) {
  const backgroundColor = event.sourceColor || "#2563eb";
  return {
    backgroundColor,
    borderColor: backgroundColor,
    color: readableTextColor(backgroundColor),
    "--event-accent": backgroundColor
  };
}

function generateUploadToken() {
  const bytes = new Uint8Array(32);
  window.crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function formatDayNumber(value) {
  return new Intl.DateTimeFormat(undefined, { day: "2-digit" }).format(value);
}

function minutesSinceStartOfDay(dateValue, dayStart) {
  return Math.max(0, Math.round((new Date(dateValue).getTime() - dayStart.getTime()) / 60000));
}

function layoutTimedEvents(dayStart, dayEnd, timedEvents) {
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

async function api(path, options = {}) {
  const response = await fetch(path, {
    credentials: "include",
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options
  });
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}));
    throw new Error(detail.detail || `Request failed: ${response.status}`);
  }
  return response.json();
}

function Login({ onLogin }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  async function submit(event) {
    event.preventDefault();
    setError("");
    try {
      const user = await api("/api/auth/login", {
        method: "POST",
        body: JSON.stringify({ username, password })
      });
      onLogin(user);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <main className="login-screen">
      <form className="login-panel" onSubmit={submit}>
        <div className="brand-row">
          <CalendarDays size={28} />
          <h1>Calendar Hub</h1>
        </div>
        <label>
          Username
          <input value={username} onChange={(event) => setUsername(event.target.value)} autoComplete="username" />
        </label>
        <label>
          Password
          <input
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            type="password"
            autoComplete="current-password"
          />
        </label>
        {error ? <p className="error">{error}</p> : null}
        <button type="submit">Sign in</button>
      </form>
    </main>
  );
}

function EventBlock({ event, onSelect }) {
  return (
    <button className="event-block" style={eventColorStyle(event)} onClick={() => onSelect(event)}>
      <span className="event-time">
        {timeLabel(event.startsAt)} - {timeLabel(event.endsAt)}
      </span>
      <span className="event-title">{event.title}</span>
      <span className="event-source">{event.sourceDisplayName}</span>
    </button>
  );
}

function DayView({ date, events, onSelect, selectedId, visibleStartHour, visibleEndHour, viewportHeight }) {
  const dayStart = startOfDay(date);
  const dayEnd = addDays(dayStart, 1);
  const visibleStart = new Date(dayStart);
  visibleStart.setHours(visibleStartHour, 0, 0, 0);
  const visibleEnd = new Date(dayStart);
  visibleEnd.setHours(visibleEndHour, 0, 0, 0);
  const visibleStartMin = visibleStartHour * 60;
  const visibleEndMin = visibleEndHour * 60;
  const dayEvents = events.filter((event) => {
    const starts = new Date(event.startsAt);
    const ends = new Date(event.endsAt);
    return ends >= dayStart && starts < dayEnd;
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

function WeekView({ date, events, onSelect, selectedId }) {
  const start = startOfDay(date);
  const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));
  return (
    <section className="week-view">
      {days.map((day) => (
        <div className="week-day" key={day.toISOString()}>
          <h2 className="view-heading">{dayLabel(day)}</h2>
          <DayView date={day} events={events} onSelect={onSelect} selectedId={selectedId} />
        </div>
      ))}
    </section>
  );
}

function MiniMonth({ anchor, onSelectDay, onShiftMonth }) {
  const monthStart = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const monthEnd = new Date(anchor.getFullYear(), anchor.getMonth() + 1, 0);
  const gridStart = new Date(monthStart);
  const offset = (gridStart.getDay() + 6) % 7;
  gridStart.setDate(gridStart.getDate() - offset);
  const gridEnd = new Date(monthEnd);
  const tail = (7 - ((gridEnd.getDay() + 6) % 7) - 1 + 7) % 7;
  gridEnd.setDate(gridEnd.getDate() + tail);
  const today = startOfDay(new Date());
  const daysInGrid = Math.round((startOfDay(gridEnd).getTime() - startOfDay(gridStart).getTime()) / DAY_MS) + 1;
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

function EventDetail({ event, onClose }) {
  if (!event) {
    return null;
  }
  return (
    <aside className="detail-panel">
      <button className="ghost close-button" onClick={onClose}>Close</button>
      <p className="source-chip" style={{ background: event.sourceColor }}>{event.sourceDisplayName}</p>
      <h2>{event.title}</h2>
      <dl>
        <dt>Time</dt>
        <dd>{new Date(event.startsAt).toLocaleString()} - {new Date(event.endsAt).toLocaleString()}</dd>
        <dt>Location</dt>
        <dd>{event.location || "None"}</dd>
        <dt>Organizer</dt>
        <dd>{event.organizerName || "Unknown"}</dd>
        <dt>Description</dt>
        <dd className="description">{event.description || "No description"}</dd>
      </dl>
      {event.joinUrl ? <a className="join-link" href={event.joinUrl} target="_blank" rel="noreferrer">Open meeting link</a> : null}
    </aside>
  );
}

function SourceSettings({ sources, onChange }) {
  const [pending, setPending] = useState({});
  const [newSource, setNewSource] = useState({
    slug: "personal-google",
    sourceType: "google-calendar",
    displayName: "Personal Google",
    color: "#2563eb",
    uploadToken: generateUploadToken()
  });
  const [createError, setCreateError] = useState("");

  async function save(source) {
    const next = pending[source.slug] || {};
    const uploadToken = typeof next.uploadToken === "string" ? next.uploadToken.trim() : "";
    await api(`/api/sources/${source.slug}`, {
      method: "PATCH",
      body: JSON.stringify({
        displayName: next.displayName ?? source.displayName,
        color: next.color ?? source.color,
        enabled: next.enabled ?? source.enabled,
        ...(uploadToken ? { uploadToken } : {})
      })
    });
    setPending({ ...pending, [source.slug]: { ...next, uploadToken: "" } });
    onChange();
  }

  async function createSource(event) {
    event.preventDefault();
    setCreateError("");
    try {
      await api("/api/sources", {
        method: "POST",
        body: JSON.stringify(newSource)
      });
      setNewSource({
        slug: "",
        sourceType: "google-calendar",
        displayName: "",
        color: "#2563eb",
        uploadToken: generateUploadToken()
      });
      onChange();
    } catch (err) {
      setCreateError(err.message);
    }
  }

  return (
    <section className="settings-panel">
      <h2>Sources</h2>
      <form className="source-create" onSubmit={createSource}>
        <input
          value={newSource.slug}
          onChange={(event) => setNewSource({ ...newSource, slug: event.target.value })}
          placeholder="source-slug"
          autoComplete="off"
        />
        <input
          value={newSource.displayName}
          onChange={(event) => setNewSource({ ...newSource, displayName: event.target.value })}
          placeholder="Display name"
          autoComplete="off"
        />
        <input
          value={newSource.sourceType}
          onChange={(event) => setNewSource({ ...newSource, sourceType: event.target.value })}
          placeholder="google-calendar"
          autoComplete="off"
        />
        <input
          type="color"
          value={newSource.color}
          onChange={(event) => setNewSource({ ...newSource, color: event.target.value })}
          title="Source color"
        />
        <input
          value={newSource.uploadToken}
          onChange={(event) => setNewSource({ ...newSource, uploadToken: event.target.value })}
          placeholder="Upload token"
          autoComplete="off"
        />
        <button type="button" onClick={() => setNewSource({ ...newSource, uploadToken: generateUploadToken() })}>Regenerate token</button>
        <button type="submit">Add source</button>
        {createError ? <p className="error">{createError}</p> : null}
      </form>
      {sources.map((source) => {
        const current = pending[source.slug] || {};
        return (
          <div className="source-row" key={source.slug}>
            <input
              value={current.displayName ?? source.displayName}
              onChange={(event) => setPending({ ...pending, [source.slug]: { ...current, displayName: event.target.value } })}
            />
            <input
              type="color"
              value={current.color ?? source.color}
              onChange={(event) => setPending({ ...pending, [source.slug]: { ...current, color: event.target.value } })}
            />
            <label className="inline-check">
              <input
                type="checkbox"
                checked={current.enabled ?? source.enabled}
                onChange={(event) => setPending({ ...pending, [source.slug]: { ...current, enabled: event.target.checked } })}
              />
              Enabled
            </label>
            <input
              value={current.uploadToken ?? ""}
              onChange={(event) => setPending({ ...pending, [source.slug]: { ...current, uploadToken: event.target.value } })}
              placeholder="New upload token"
              autoComplete="off"
            />
            <button type="button" onClick={() => setPending({ ...pending, [source.slug]: { ...current, uploadToken: generateUploadToken() } })}>Generate token</button>
            <button onClick={() => save(source)}>Save</button>
            <p className="source-meta">
              Last sync: {dateTimeLabel(source.lastSuccessAt)} | Events: {source.lastEventCount ?? 0}
            </p>
          </div>
        );
      })}
    </section>
  );
}

function AppShell({ user, onLogout }) {
  const [anchor, setAnchor] = useState(startOfDay(new Date()));
  const [events, setEvents] = useState([]);
  const [sources, setSources] = useState([]);
  const [selected, setSelected] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showFullDay, setShowFullDay] = useState(localStorage.getItem("calendarHubFullDay") === "1");
  const [viewportHeight, setViewportHeight] = useState(typeof window !== "undefined" ? window.innerHeight : 900);

  const range = useMemo(() => {
    const start = startOfDay(anchor);
    const end = addDays(start, 1);
    return { start, end };
  }, [anchor]);

  async function refresh() {
    const [nextEvents, nextSources] = await Promise.all([
      api(`/api/events?start=${encodeURIComponent(iso(range.start))}&end=${encodeURIComponent(iso(range.end))}`),
      api("/api/sources")
    ]);
    setEvents(nextEvents);
    setSources(nextSources);
  }

  useEffect(() => {
    refresh().catch(console.error);
  }, [range.start.getTime(), range.end.getTime()]);

  useEffect(() => {
    localStorage.setItem("calendarHubFullDay", showFullDay ? "1" : "0");
  }, [showFullDay]);

  useEffect(() => {
    const onResize = () => setViewportHeight(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    const intervalId = setInterval(() => {
      refresh().catch(console.error);
    }, AUTO_REFRESH_MS);

    const onFocus = () => {
      refresh().catch(console.error);
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        refresh().catch(console.error);
      }
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [range.start.getTime(), range.end.getTime()]);

  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    onLogout();
  }

  function shiftAnchorMonth(delta) {
    const next = new Date(anchor);
    next.setMonth(next.getMonth() + delta);
    setAnchor(startOfDay(next));
  }

  return (
    <main className="app-shell">
      <header className="top-bar outlook">
        <div className="brand-row app-brand">
          <CalendarRange size={22} />
          <h1>Calendar</h1>
          <p className="eyebrow">{user.username}</p>
        </div>
        <div className="top-actions">
          <button
            className={`ghost hours-toggle ${showFullDay ? "active" : ""}`}
            onClick={() => setShowFullDay((value) => !value)}
            title={showFullDay ? "Switch to workday hours" : "Switch to full day"}
          >
            <Clock3 size={15} />
            {showFullDay ? "24h" : "07-18"}
          </button>
          <button className="icon-button ghost" onClick={() => setShowSettings(!showSettings)} title="Settings"><Settings size={20} /></button>
          <button className="icon-button ghost" onClick={logout} title="Sign out"><LogOut size={20} /></button>
        </div>
      </header>

      <section className="workspace">
        <aside className="sidebar">
          <MiniMonth anchor={anchor} onSelectDay={setAnchor} onShiftMonth={shiftAnchorMonth} />
        </aside>

        <section className="calendar-pane">
          <div className="pane-header">
            <h2>{fullDayTitle(anchor)}</h2>
          </div>
          {showSettings ? <SourceSettings sources={sources} onChange={refresh} /> : null}
          <DayView
            date={range.start}
            events={events}
            onSelect={setSelected}
            selectedId={selected?.id || null}
            visibleStartHour={showFullDay ? 0 : 7}
            visibleEndHour={showFullDay ? 24 : 18}
            viewportHeight={viewportHeight}
          />
        </section>
      </section>
      <EventDetail event={selected} onClose={() => setSelected(null)} />
    </main>
  );
}

function Root() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api("/api/auth/me")
      .then(setUser)
      .catch(() => setUser(null))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <main className="loading">Loading...</main>;
  }
  if (!user) {
    return <Login onLogin={setUser} />;
  }
  return <AppShell user={user} onLogout={() => setUser(null)} />;
}

createRoot(document.getElementById("root")).render(<Root />);
