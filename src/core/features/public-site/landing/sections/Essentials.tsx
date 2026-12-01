import { FeatureList, type Feature } from "./FeatureList";

const essentials: Feature[] = [
  { icon: "user", title: "Book multiple hosts together", text: "Publish a free collective event that offers times when its required hosts and enough optional hosts are free." },
  { icon: "calendar", title: "Google Calendar and Meet", text: "Busy times block availability, and each booking lands on your calendar, with a Meet link when you choose Meet." },
  { icon: "file", title: "Calendar files", text: "Every confirmation offers an .ics file, so invitees on any calendar can add the booking." },
  { icon: "mail", title: "Honest email", text: "Confirmations and changes say what actually happened. If the meeting link isn’t ready yet, the email says so, and one more email brings it." },
  { icon: "bell", title: "24-hour and 1-hour reminders", text: "Invitees and your team hear from Dial a day before and an hour before." },
];

/** The pieces around a booking that come built in. */
export function Essentials() {
  return <section className="column" id="essentials" aria-labelledby="essentials-title">
    <h2 id="essentials-title" className="stacked"><span>Everything</span> <span>a booking needs.</span></h2>
    <p className="column-lede">Publish your hours, share a booking link, and let Dial handle confirmations and reminders.</p>
    <FeatureList items={essentials} />
  </section>;
}
