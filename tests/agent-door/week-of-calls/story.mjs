// A made-up week, 11 to 15 January 2027. Fernhollow Software sells Tallybin, stock-control software for small
// wholesalers. Three salespeople take calls. Marguerite Voss runs sales and reads the answer on Friday.
export const eastern = "America/New_York", pacific = "America/Los_Angeles";
export const day = { mon: "2027-01-11", tue: "2027-01-12", wed: "2027-01-13", thu: "2027-01-14", fri: "2027-01-15" };
const offsets = { [eastern]: "-05:00", [pacific]: "-08:00" };
/** A wall time in January, when neither zone changes its clock. */
export const at = (date, hour, zone) => new Date(`${date}T${String(hour).padStart(2, "0")}:00:00${offsets[zone]}`).toISOString();

/** Each salesperson is one Dial installation, because an installation has one host. */
export const sellers = {
  nadia: { name: "Nadia Brandt", zone: eastern },
  owen: { name: "Owen Castellano", zone: eastern },
  priya: { name: "Priya Raman", zone: pacific, calendar: true },
};
/** Four one-hour starts each weekday: 10:00, 11:00, 13:00 and 14:00 in the salesperson's zone. */
export const callHours = [1, 2, 3, 4, 5].flatMap(weekday => [[600, 720], [780, 900]].map(([startMinute, endMinute]) => ({ weekday, startMinute, endMinute })));
/** First-year price of each plan in US dollars: 149, 390 and 950 a month. */
export const plans = { Starter: 1788, Growth: 4680, Scale: 11400 };
/** How each source is written on a booking. Phone and email callers ask the agent to book. */
export const tags = {
  website: { utm_source: "website" }, webinar: { utm_source: "webinar", utm_campaign: "january-webinar" },
  partner: { utm_source: "partner" }, phone: { utm_source: "phone" }, email: { utm_source: "email" },
};
export const askedTheAgent = new Set(["phone", "email"]);

/** Reference, seller, day and hour as first booked | customer | company | zone | source | plan | how it ended. */
export const calls = `
N1 nadia mon 10|Harriet Boone|Boone Paper Goods|E|website|Growth|kept
N2 nadia mon 13|Luis Ortega|Ortega Tile Supply|E|webinar|Starter|kept
N3 nadia tue 10|Fiona Achterberg|Achterberg Linens|E|webinar|Growth|no_show
N4 nadia tue 14|Samir Haddad|Haddad Spice|P|phone|Starter|kept
N5 nadia wed 11|Greta Lindqvist|Lindqvist Lighting|E|website|Scale|kept
N6 nadia wed 13|Tobias Crane|Crane Bottling|E|partner|Growth|kept
N7 nadia thu 10|Imani Wells|Wells Garden Supply|E|website|Starter|kept
N8 nadia thu 14|Dmitri Volkov|Volkov Fasteners|P|webinar|Growth|no_show
N9 nadia fri 10|Carmen Ruiz|Ruiz Floral|E|website|Starter|kept
N10 nadia thu 11|Petra Novak|Novak Candles|E|website|Starter|kept
O1 owen mon 11|Walter Finch|Finch Hardware|E|website|Growth|kept
O2 owen mon 14|Aisha Karim|Karim Textiles|E|webinar|Scale|kept
O3 owen tue 10|Jonah Pike|Pike Marine Parts|E|website|Growth|kept
O4 owen tue 11|Lena Fischer|Fischer Optics|E|partner|Scale|kept
O5 owen tue 13|Marcus Oyelaran|Oyelaran Foods|E|phone|Starter|kept
O6 owen tue 14|Beth Sandoval|Sandoval Wine|P|website|Growth|kept
O7 owen wed 10|Rafael Mendes|Mendes Coffee|E|website|Starter|kept
O8 owen thu 10|Yuki Tanaka|Tanaka Paper|E|webinar|Growth|kept
O9 owen thu 14|Colin Marsh|Marsh Tools|E|website|Starter|cancelled
O10 owen fri 13|Nora Whitlock|Whitlock Seeds|E|email|Growth|kept
P1 priya mon 10|Dana Kessler|Kessler Surf|P|website|Growth|kept
P2 priya mon 13|Elias Thorne|Thorne Books|E|partner|Starter|kept
P3 priya tue 10|Ruth Abernathy|Abernathy Toys|P|webinar|Growth|kept
P4 priya wed 10|Gordon Pell|Pell Cycles|P|website|Scale|kept
P5 priya wed 11|Mei Castillo|Castillo Ceramics|P|website|Starter|kept
P6 priya wed 13|Hollis Drury|Drury Pet Supply|P|partner|Growth|no_show
P7 priya thu 10|Vera Stanton|Stanton Leather|P|webinar|Growth|never_contact
P8 priya thu 11|Abel Quintero|Quintero Citrus|P|website|Growth|kept
P9 priya thu 14|Sunita Bhatt|Bhatt Jewelry|E|phone|Scale|kept
P10 priya fri 10|Theo Lang|Lang Audio|P|webinar|Starter|kept`.trim().split("\n").map(line => {
  const [slot, name, company, zone, source, plan, ending] = line.split("|"), [ref, seller, weekday, hour] = slot.split(" ");
  return { ref, seller, date: day[weekday], hour: Number(hour), name, zone: zone === "E" ? eastern : pacific, source, plan, ending,
    email: `${name.split(" ")[0]}@${company.replaceAll(" ", "-")}.example.com`.toLowerCase() };
});

/** People who found no time that suited them and left a request on the booking page. */
export const requests = [
  { seller: "owen", name: "Kofi Mensah", email: "kofi@mensah-lumber.example.com", zone: eastern, date: day.wed, startMinute: 600, endMinute: 720 },
  { seller: "nadia", name: "Odette Marchand", email: "odette@marchand-rugs.example.com", zone: pacific, date: day.thu, startMinute: 780, endMinute: 900 },
  { seller: "priya", name: "Ingrid Solberg", email: "ingrid@solberg-ski.example.com", zone: pacific, date: day.fri, startMinute: 960, endMinute: 1020 },
];
