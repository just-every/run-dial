import assert from "node:assert/strict";
import { contract } from "../contract.mjs";
import { address, askingPolicy, at, practiceOfTwo, zone } from "./practice-of-two.mjs";

const manageLink = /https?:\/\/\S+\/manage\/([\w-]+)/;

contract(["NOTIFY-001", "NOTIFY-009", "BOOK-008", "AGENT-001"], "a client hears that their visit is off also when it was booked without mail, in the business's own words and with a link that opens", async () => {
  const r = await practiceOfTwo();
  try {
    const event = await r.publish("pat", "visit", {}, { cancellationSubject: "Your visit is off", cancellationBody: "Dear {invitee first name}, {event name} on {date and time} will not happen. {message}" });
    const quiet = async (name, hours) => r.ok("bookings.create", r.booking(name, at(hours), event, { notify: false }));
    const read = async mail => {
      const [, token] = mail.text.match(manageLink);
      const response = await r.request(`${r.origin}/api/public/manage/${token}`);
      assert.equal(response.status, 200, "the link in the mail opens");
      return (await response.json()).state;
    };

    // The agent calls it off. The answer says that the mail is queued, and it does arrive.
    const ada = await quiet("Ada", 50);
    const gone = await r.ok("bookings.cancel", { ...r.target(ada), reason: "The heating failed." });
    assert.equal(gone.notices.queued, true);
    const told = await r.letter(address("Ada"), "Your visit is off");
    assert.match(told.text, /Dear Ada, New patient visit on .* will not happen\. The heating failed\./);
    assert.equal(await read(told), "cancelled");
    const { deliveries } = await r.ok("delivery.list", { id: ada.id });
    assert.equal(deliveries.find(row => row.id === gone.notices.deliveryId).state, "succeeded");

    // So does the host's own cancellation of such a booking.
    const bea = await quiet("Bea", 52);
    const response = await r.api(`/api/app/bookings/${bea.id}/cancel`, { method: "POST", body: JSON.stringify({ reason: "Closed." }) });
    assert.equal(response.status, 200, await response.clone().text());
    assert.equal(await read(await r.letter(address("Bea"), "Your visit is off")), "cancelled");

    // A booking whose mail did go out keeps the link that the client has.
    const cy = await r.ok("bookings.create", r.booking("Cy", at(54), event));
    const [, first] = (await r.letter(address("Cy"), "Booking confirmed")).text.match(manageLink);
    await r.ok("bookings.cancel", r.target(cy));
    assert.equal((await r.letter(address("Cy"), "Your visit is off")).text.match(manageLink)[1], first);
  } finally { await r.close(); }
});

contract(["TEAM-001", "BOOK-009", "NOTIFY-009", "AGENT-001"], "a visit goes to the other person also when the words it was booked under name a question that person never asks", async () => {
  const r = await practiceOfTwo();
  try {
    const question = (key, label) => ({ key, kind: "text", label, required: false, options: [] });
    const joss = await r.publish("joss", "visit-joss", { questions: [question("q_where_it_hurts", "Where does it hurt?")] },
      { confirmationBody: "See you, {invitee first name}. You wrote: {answer.q_where_it_hurts}", rescheduleBody: "A change. You wrote: {answer.q_where_it_hurts}. {message}" });
    const pat = await r.publish("pat", "visit", { questions: [question("q_who_referred_you", "Who referred you?")] });
    const give = visit => ({ ...r.target(visit), startAt: visit.occurrence.startAt, inviteeTimezone: zone, toEventTypeId: pat, reason: "Joss is ill." });
    const ada = await r.ok("bookings.create", r.booking("Ada", at(50), joss, { answers: { q_where_it_hurts: "My knee" } }));
    const bea = await r.ok("bookings.create", r.booking("Bea", at(52), joss));

    // The owner reads the very mail before saying yes.
    await r.adopt(askingPolicy());
    const asked = await r.held("bookings.reschedule", give(ada));
    assert.match(asked.text, /You wrote: My knee/);
    await r.adopt({ ...askingPolicy(), rules: [{ id: "all", class: "*", do: "autonomous" }, { id: "mail", class: "external", do: "autonomous" }] });
    for (const [visit, name, wrote] of [[ada, "Ada", "My knee"], [bea, "Bea", "Not answered"]]) {
      const moved = await r.ok("bookings.reschedule", give(visit));
      assert.equal((await r.ok("bookings.read", { id: moved.id })).person, undefined, "Pat has it now");
      const told = await r.letter(address(name), "Now with Pat");
      assert.match(told.text, /now with Pat instead of Joss Amin/);
      assert.ok(told.text.includes(`You wrote: ${wrote}. Joss is ill.`), told.text);
    }
  } finally { await r.close(); }
});

contract(["NOTIFY-001", "TEAM-001"], "a mail says whom the visit is with unless its title names them, and a name inside another word is no name", async () => {
  const r = await practiceOfTwo();
  try {
    const first = async (name, hours, who, slug, title) => {
      await r.ok("bookings.create", r.booking(name, at(hours), await r.publish(who, slug, { title })));
      return (await r.letter(address(name), "Confirmed")).text.split("\n")[0];
    };
    assert.equal(await first("Ann", 50, "pat", "visit", "New patient visit"), "New patient visit with Pat");
    assert.equal(await first("Ben", 52, "pat", "pats", "Pat's early visit"), "Pat's early visit");
    assert.equal(await first("Cleo", 54, "joss", "joss", "Hour with joss amin"), "Hour with joss amin");
  } finally { await r.close(); }
});

contract(["NOTIFY-001", "NOTIFY-009", "PUBLIC-006", "AGENT-001"], "the host's copy, the owner's request and the agent's answer say what the client's own mail really says", async () => {
  const r = await practiceOfTwo(), reason = "Joss is ill.";
  try {
    const pat = await r.publish("pat", "visit"), joss = await r.publish("joss", "visit-joss", {}, { rescheduleBody: "See you on {date and time}.", cancellationBody: "Your {event name} is off." });
    const cancel = async (name, hours, event, said = reason) => r.ok("bookings.cancel", { ...r.target(await r.ok("bookings.create", r.booking(name, at(hours), event))), reason: said });
    // A reason typed over two lines is still one line of the mail.
    const ann = await cancel("Ann", 50, pat, "Joss is\r\nill.");
    assert.ok((await r.letter(address("Ann"), "Booking cancelled")).text.includes(`Reason: ${reason}`));
    assert.match(ann.notices.next, /emails the invitee that the booking is cancelled, with its time and any reason you gave/);

    // Joss's saved words leave the reason and the time out, so nobody is told that the client has them.
    const ben = await cancel("Ben", 52, joss);
    assert.ok(!(await r.letter(address("Ben"), "Booking cancelled")).text.includes(reason));
    const copy = (await r.letter(address("Joss"), "Booking cancelled")).text;
    assert.ok(copy.includes(`Not told to the client:\nReason: ${reason}`), copy);
    assert.match(ben.notices.next, /in the business's own saved words, with the service and their private link/);
    assert.match(ben.notices.next, /Those words leave out the time and any reason you gave\./);

    // With words that do carry it, and with Dial's own, the copy says so.
    const other = await r.publish("joss", "check-joss", {}, { cancellationBody: "Off: {message}" });
    await cancel("Cleo", 54, other);
    assert.ok((await r.letter(address("Cleo"), "Booking cancelled")).text.includes(`Off: ${reason}`));
    await r.letter(address("Joss"), "Booking cancelled");
    const copies = () => r.mail.filter(message => message.to === address("Joss") && message.subject.startsWith("Booking cancelled")).map(message => message.text);
    for (let tries = 0; tries < 40 && copies().length < 2; tries++) await r.scheduled();
    assert.ok(copies().at(-1).includes(`Told to the client:\nReason: ${reason}`), copies().at(-1));

    // A client whose mail is stopped reads nothing, so the move's copy does not claim it either.
    const dee = await r.ok("bookings.create", r.booking("Dee", at(56), joss));
    const eli = await r.ok("bookings.create", r.booking("Eli", at(58), other));
    await r.ok("clients.stop", { email: address("Eli") });
    await r.ok("bookings.reschedule", { ...r.target(eli), startAt: at(59), inviteeTimezone: zone, reason });
    assert.ok((await r.letter(address("Joss"), "Rescheduled")).text.includes(`Not told to the client:\nReason: ${reason}`));

    // The owner is asked with the mail itself, and is not told that it carries a reason which it leaves out.
    await r.adopt(askingPolicy());
    const asked = await r.held("bookings.reschedule", { ...r.target(dee), startAt: at(57), inviteeTimezone: zone, reason });
    assert.ok(!asked.text.includes(reason) && asked.items.includes(`Reason, which the client's mail leaves out: ${reason}`), JSON.stringify(asked));
  } finally { await r.close(); }
});
