import { useState } from "react";
import { api } from "../lib/api.js";
import { generateUploadToken } from "../lib/tokens.js";
import { dateTimeLabel } from "../lib/dates.js";

export default function SourceSettings({ sources, onChange }) {
  const [pending, setPending] = useState({});
  const [newSource, setNewSource] = useState({
    slug: "personal-google",
    sourceType: "google-calendar",
    displayName: "Personal Google",
    color: "#2563eb",
    uploadToken: generateUploadToken()
  });
  const [createError, setCreateError] = useState("");
  const [saveErrors, setSaveErrors] = useState({});
  const [saving, setSaving] = useState({});
  const [creating, setCreating] = useState(false);

  async function save(source) {
    const next = pending[source.slug] || {};
    const uploadToken = typeof next.uploadToken === "string" ? next.uploadToken.trim() : "";
    setSaving(value => ({ ...value, [source.slug]: true }));
    setSaveErrors(value => ({ ...value, [source.slug]: "" }));
    try {
      await api(`/api/sources/${source.slug}`, {
        method: "PATCH",
        body: JSON.stringify({
          displayName: next.displayName ?? source.displayName,
          color: next.color ?? source.color,
          enabled: next.enabled ?? source.enabled,
          ...(uploadToken ? { uploadToken } : {})
        })
      });
      setPending(value => ({ ...value, [source.slug]: {} }));
      await onChange();
    } catch (failure) {
      setSaveErrors(value => ({ ...value, [source.slug]: `Could not save source. ${failure.message}` }));
    } finally {
      setSaving(value => ({ ...value, [source.slug]: false }));
    }
  }

  async function createSource(event) {
    event.preventDefault();
    setCreateError("");
    setCreating(true);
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
      await onChange();
    } catch (err) {
      setCreateError(err.message);
    } finally {
      setCreating(false);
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
        <button type="submit" disabled={creating}>Add source</button>
        {createError ? <p className="error" role="alert">{createError}</p> : null}
      </form>
      {sources.map((source) => {
        const current = pending[source.slug] || {};
        return (
          <div className="source-row" key={source.slug}>
            <input
              aria-label={`${source.displayName} display name`}
              value={current.displayName ?? source.displayName}
              onChange={(event) => setPending({ ...pending, [source.slug]: { ...current, displayName: event.target.value } })}
            />
            <input
              type="color"
              aria-label={`${source.displayName} color`}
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
              aria-label={`${source.displayName} new upload token`}
              value={current.uploadToken ?? ""}
              onChange={(event) => setPending({ ...pending, [source.slug]: { ...current, uploadToken: event.target.value } })}
              placeholder="New upload token"
              autoComplete="off"
            />
            <button type="button" onClick={() => setPending({ ...pending, [source.slug]: { ...current, uploadToken: generateUploadToken() } })}>Generate token</button>
            <button onClick={() => save(source)} disabled={saving[source.slug]}>Save</button>
            {saveErrors[source.slug] ? <p className="source-meta error" role="alert">{saveErrors[source.slug]}</p> : null}
            <p className="source-meta">
              Last sync: {dateTimeLabel(source.lastSuccessAt)} | Events: {source.lastEventCount ?? 0}
            </p>
          </div>
        );
      })}
    </section>
  );
}
