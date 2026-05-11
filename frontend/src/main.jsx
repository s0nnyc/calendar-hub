import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import { CalendarDays, ChevronLeft, ChevronRight, LogOut, Settings, CalendarRange } from "lucide-react";
import "./styles.css";

const DAY_MS = 24 * 60 * 60 * 1000;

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

function monthTitle(value) {
  return new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(value);
}

function dateTimeLabel(value) {
  if (!value) {
    return "Never";
  }
  return new Date(value).toLocaleString();
}

function formatDayNumber(value) {
  return new Intl.DateTimeFormat(undefined, { day: "2-digit" }).format(value);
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
    <button className="event-block" style={{ borderLeftColor: event.sourceColor }} onClick={() => onSelect(event)}>
      <span className="event-time">
        {timeLabel(event.startsAt)} - {timeLabel(event.endsAt)}
      </span>
      <span className="event-title">{event.title}</span>
      <span className="event-source">{event.sourceDisplayName}</span>
    </button>
  );
}

function DayView({ date, events, onSelect }) {
  const dayStart = startOfDay(date);
  const dayEnd = addDays(dayStart, 1);
  const dayEvents = events.filter((event) => {
    const starts = new Date(event.startsAt);
    const ends = new Date(event.endsAt);
    return ends >= dayStart && starts < dayEnd;
  });

  return (
    <section className="day-view">
      <h2 className="view-heading">{dayLabel(dayStart)}</h2>
      <div className="event-list">
        {dayEvents.length ? dayEvents.map((event) => <EventBlock key={event.id} event={event} onSelect={onSelect} />) : <p className="empty">No events.</p>}
      </div>
    </section>
  );
}

function WeekView({ date, events, onSelect }) {
  const start = startOfDay(date);
  const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));
  return (
    <section className="week-view">
      {days.map((day) => (
        <div className="week-day" key={day.toISOString()}>
          <h2 className="view-heading">{dayLabel(day)}</h2>
          <DayView date={day} events={events} onSelect={onSelect} />
        </div>
      ))}
    </section>
  );
}

function MiniMonth({ anchor, onSelectDay }) {
  const monthStart = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const gridStart = new Date(monthStart);
  const offset = (gridStart.getDay() + 6) % 7;
  gridStart.setDate(gridStart.getDate() - offset);
  const today = startOfDay(new Date());
  const cells = Array.from({ length: 42 }, (_, index) => addDays(gridStart, index));

  return (
    <section className="mini-month">
      <h3>{monthTitle(anchor)}</h3>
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

  async function save(source) {
    const next = pending[source.slug] || {};
    await api(`/api/sources/${source.slug}`, {
      method: "PATCH",
      body: JSON.stringify({
        displayName: next.displayName ?? source.displayName,
        color: next.color ?? source.color,
        enabled: next.enabled ?? source.enabled
      })
    });
    onChange();
  }

  return (
    <section className="settings-panel">
      <h2>Sources</h2>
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
  const [view, setView] = useState(localStorage.getItem("calendarHubView") || "day");
  const [anchor, setAnchor] = useState(startOfDay(new Date()));
  const [events, setEvents] = useState([]);
  const [sources, setSources] = useState([]);
  const [selected, setSelected] = useState(null);
  const [showSettings, setShowSettings] = useState(false);

  const range = useMemo(() => {
    const start = startOfDay(anchor);
    const end = view === "week" ? addDays(start, 7) : addDays(start, 1);
    return { start, end };
  }, [anchor, view]);

  async function refresh() {
    const [nextEvents, nextSources] = await Promise.all([
      api(`/api/events?start=${encodeURIComponent(iso(range.start))}&end=${encodeURIComponent(iso(range.end))}`),
      api("/api/sources")
    ]);
    setEvents(nextEvents);
    setSources(nextSources);
  }

  useEffect(() => {
    localStorage.setItem("calendarHubView", view);
  }, [view]);

  useEffect(() => {
    refresh().catch(console.error);
  }, [range.start.getTime(), range.end.getTime()]);

  async function logout() {
    await api("/api/auth/logout", { method: "POST" });
    onLogout();
  }

  return (
    <main className="app-shell">
      <header className="top-bar outlook">
        <div className="brand-row app-brand">
          <CalendarRange size={22} />
          <h1>Calendar</h1>
          <p className="eyebrow">{user.username}</p>
        </div>
        <nav className="view-controls">
          <button className="icon-button ghost" onClick={() => setAnchor(addDays(anchor, view === "week" ? -7 : -1))} title="Previous"><ChevronLeft size={20} /></button>
          <button className={view === "day" ? "active" : ""} onClick={() => setView("day")}>Day</button>
          <button className={view === "week" ? "active" : ""} onClick={() => setView("week")}>Work week</button>
          <button className="ghost" onClick={() => setAnchor(startOfDay(new Date()))}>Today</button>
          <button className="icon-button ghost" onClick={() => setAnchor(addDays(anchor, view === "week" ? 7 : 1))} title="Next"><ChevronRight size={20} /></button>
        </nav>
        <div className="top-actions">
          <button className="icon-button ghost" onClick={() => setShowSettings(!showSettings)} title="Settings"><Settings size={20} /></button>
          <button className="icon-button ghost" onClick={logout} title="Sign out"><LogOut size={20} /></button>
        </div>
      </header>

      <section className="workspace">
        <aside className="sidebar">
          <MiniMonth anchor={anchor} onSelectDay={setAnchor} />
          <section className="source-list">
            <h3>My calendars</h3>
            {sources.map((source) => (
              <button key={source.slug} className="source-item" onClick={() => setShowSettings(true)}>
                <i style={{ background: source.color }} />
                <span>{source.displayName}</span>
              </button>
            ))}
          </section>
        </aside>

        <section className="calendar-pane">
          <div className="pane-header">
            <h2>{monthTitle(anchor)}</h2>
          </div>
          {showSettings ? <SourceSettings sources={sources} onChange={refresh} /> : null}
          {view === "week" ? <WeekView date={range.start} events={events} onSelect={setSelected} /> : <DayView date={range.start} events={events} onSelect={setSelected} />}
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
