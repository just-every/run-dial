import { EventCard, PublicFooter, PublicHeader, PublicTheme } from "../../public-booking";
import type { PublicTeamPage } from "../public-page";

export function TeamBookingPage({ team, hostHandle, eventTypes }: PublicTeamPage) {
  return <PublicTheme>
    <PublicHeader />
    <main className="pb-profile-page">
      <section className="pb-profile-intro">
        <h1>{team.name}</h1>
      </section>
      <section className="pb-profile-events" aria-labelledby="team-sessions">
        <h2 id="team-sessions">Choose a session</h2>
        {eventTypes.length
          ? <div className="pb-event-list">
            {eventTypes.map(eventType => <EventCard key={eventType.slug} eventType={eventType} handle={hostHandle} />)}
          </div>
          : <p className="pb-empty-sessions">No sessions are currently open.</p>}
      </section>
    </main>
    <PublicFooter />
  </PublicTheme>;
}
