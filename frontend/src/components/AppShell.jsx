import { useEffect, useState } from "react";
import { LogOut, Settings, CalendarRange, Clock3 } from "lucide-react";
import { api } from "../lib/api.js";
import { startOfDay, addDays, iso, fullDayTitle, shiftMonth } from "../lib/dates.js";
import { useCalendarData } from "../hooks/useCalendarData.js";
import DayView from "./DayView.jsx";
import MiniMonth from "./MiniMonth.jsx";
import EventDetail from "./EventDetail.jsx";
import SourceSettings from "./SourceSettings.jsx";
import ErrorBanner from "./ErrorBanner.jsx";

export default function AppShell({ user, onLogout }) {
  const [anchor, setAnchor] = useState(() => startOfDay(new Date()));
  const [selectedId, setSelectedId] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showFullDay, setShowFullDay] = useState(localStorage.getItem("calendarHubFullDay") === "1");
  const [viewportHeight, setViewportHeight] = useState(window.innerHeight);
  const [logoutError, setLogoutError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const { events, sources, error, refresh } = useCalendarData(iso(anchor), iso(addDays(anchor, 1)), onLogout);
  const selected = events.find(event => event.id === selectedId) || null;

  useEffect(() => {
    localStorage.setItem("calendarHubFullDay", showFullDay ? "1" : "0");
  }, [showFullDay]);

  useEffect(() => {
    const onResize = () => setViewportHeight(window.innerHeight);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  async function logout() {
    setSigningOut(true);
    setLogoutError("");
    try {
      await api("/api/auth/logout", { method: "POST" });
      onLogout();
    } catch (failure) {
      setLogoutError(`Could not sign out. ${failure.message}`);
    } finally {
      setSigningOut(false);
    }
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
          <button className={`ghost hours-toggle ${showFullDay ? "active" : ""}`}
            onClick={() => setShowFullDay(value => !value)}
            title={showFullDay ? "Switch to workday hours" : "Switch to full day"}>
            <Clock3 size={15} />{showFullDay ? "24h" : "07-18"}
          </button>
          <button className="icon-button ghost" onClick={() => setShowSettings(value => !value)} title="Settings"><Settings size={20} /></button>
          <button className="icon-button ghost" onClick={logout} disabled={signingOut} title="Sign out"><LogOut size={20} /></button>
        </div>
      </header>
      <section className="workspace">
        <aside className="sidebar">
          <MiniMonth anchor={anchor} onSelectDay={setAnchor} onShiftMonth={delta => setAnchor(value => shiftMonth(value, delta))} />
        </aside>
        <section className="calendar-pane">
          <div className="pane-header"><h2>{fullDayTitle(anchor)}</h2></div>
          <ErrorBanner message={error} onRetry={refresh} />
          <ErrorBanner message={logoutError} onRetry={logout} />
          {showSettings ? <SourceSettings sources={sources} onChange={refresh} /> : null}
          <DayView date={anchor} events={events} onSelect={event => setSelectedId(event.id)} selectedId={selectedId}
            visibleStartHour={showFullDay ? 0 : 7} visibleEndHour={showFullDay ? 24 : 18} viewportHeight={viewportHeight} />
        </section>
      </section>
      <EventDetail event={selected} onClose={() => setSelectedId(null)} />
    </main>
  );
}
