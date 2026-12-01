import { Link } from "@tanstack/react-router";
import { MiniDial } from "../../../shared/drawing/MiniDial";

type CardEvent = { slug: string; title: string; description: string; durationMinutes: number; locationLabel?: string };

export function EventCard({ eventType, handle }: { eventType: CardEvent; handle: string }) {
  return <article className="pb-event-card">
    <div className="pb-event-art" style={{ justifyContent: "flex-end" }}><MiniDial /></div>
    <div className="pb-event-card-body">
      <h3>{eventType.title}</h3>
      <p>{eventType.description}</p>
      <div className="pb-event-meta">
        <span>{eventType.durationMinutes} minutes</span>
        {eventType.locationLabel ? <span>{eventType.locationLabel}</span> : null}
      </div>
      <Link className="pb-primary-link" to="/book/$handle/$slug" params={{ handle, slug: eventType.slug }}>View session <span aria-hidden="true">→</span></Link>
    </div>
  </article>;
}
