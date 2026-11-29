import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../lib/api.js";

export function useCalendarData(start, end, onUnauthorized) {
  const [data, setData] = useState({ events: [], sources: [] });
  const [error, setError] = useState("");
  const current = useRef({ version: 0, controller: null });

  const refresh = useCallback(async () => {
    current.current.controller?.abort();
    const controller = new AbortController();
    const version = ++current.current.version;
    current.current.controller = controller;
    try {
      const query = new URLSearchParams({ start, end });
      const [events, sources] = await Promise.all([
        api(`/api/events?${query}`, { signal: controller.signal }),
        api("/api/sources", { signal: controller.signal })
      ]);
      if (version !== current.current.version) return;
      setData({ events, sources });
      setError("");
    } catch (failure) {
      if (version !== current.current.version || failure.name === "AbortError") return;
      if (failure.status === 401) onUnauthorized();
      else setError(`Could not refresh the calendar. ${failure.message}`);
    }
  }, [start, end, onUnauthorized]);

  useEffect(() => {
    refresh();
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };
    const interval = setInterval(refresh, 15000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      ++current.current.version;
      current.current.controller?.abort();
      clearInterval(interval);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refresh]);

  return { ...data, error, refresh };
}
