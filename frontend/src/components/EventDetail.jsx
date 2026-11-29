
export default function EventDetail({ event, onClose }) {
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
