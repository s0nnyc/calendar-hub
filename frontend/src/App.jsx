import { useCallback, useEffect, useState } from "react";
import { api } from "./lib/api.js";
import Login from "./components/Login.jsx";
import AppShell from "./components/AppShell.jsx";
import ErrorBanner from "./components/ErrorBanner.jsx";

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const clearUser = useCallback(() => setUser(null), []);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    api("/api/auth/me", { signal: controller.signal })
      .then(setUser)
      .catch(failure => {
        if (controller.signal.aborted) return;
        if (failure.status === 401) setUser(null);
        else setError(`Could not check your session. ${failure.message}`);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attempt]);

  if (loading) return <main className="loading">Loading...</main>;
  if (error) return <main className="login-screen"><ErrorBanner message={error} onRetry={() => setAttempt(value => value + 1)} /></main>;
  if (!user) return <Login onLogin={setUser} />;
  return <AppShell user={user} onLogout={clearUser} />;
}
