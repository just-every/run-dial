import { lobbyResponse } from "../../base/lobby";
import { identity } from "../../identity";
import { escapeHtml } from "../features/delivery";
import { publicLookFrom, publicLookStatement } from "../features/site-look";
import type { AppServices } from "./services";

type Services = Pick<AppServices, "hostProfile" | "sharedPages" | "payments">;
type Open = Awaited<ReturnType<typeof openPages>>;

/** What a visitor can book here now: the pages over several people first, then each person with a page of their own. */
async function openPages(services: Services) {
  const [shared, people] = await Promise.all([services.sharedPages.open(), services.hostProfile.people.open({ alone: true })]);
  return { shared, people, links: [
    ...shared.map(page => ({ href: `/book/${page.handle}/${page.slug}`, label: page.title })),
    ...people.map(person => ({ href: `/book/${person.handle}`, label: person.name })),
  ] };
}

/** The Lobby at `/`. Where something can be booked it shows the way there, whatever setup still needs: the operator's Sign in leads on to that. */
export async function frontPage(request: Request, bindings: { DB: D1Database; AUTH_ORIGIN: string }, services: Services, claimed: (db: D1Database) => Promise<boolean>) {
  let open: Open | undefined, ready = false;
  const lobby = await lobbyResponse(request, bindings, identity, async db => {
    [open, ready] = await Promise.all([openPages(services), claimed(db)]);
    return ready || open.links.length > 0;
  });
  return lobby && open?.links.length ? bookable(lobby, await businessName(bindings.DB, open, services), open, ready) : lobby;
}

/** The name the business gave Dial: from its own site, its configuration, its shared page or, for several people, its receipts. A single person's page is theirs. */
async function businessName(db: D1Database, { shared, people }: Open, services: Services) {
  const look = publicLookFrom(await publicLookStatement(db).all());
  const configured = identity.deployment === identity.product ? undefined : identity.deployment;
  return (look.kind === "site" ? look.name : null) ?? configured ?? shared[0]?.name ?? (people.length === 1 ? people[0].name : (await services.payments.settings()).businessName ?? identity.product);
}

function bookable(lobby: Response, business: string, { links }: Open, ready: boolean) {
  const text = (value: string) => ({ element(element: Element) { element.setInnerContent(value); } });
  const buttons = links.map(({ href, label }) => `<a class="btn" href="${escapeHtml(href)}">${escapeHtml(label)}</a>`).join("");
  return new HTMLRewriter()
    // Clients can book before the owner has finished setup, and the document still tells which it is.
    .on("html", { element(element) { if (!ready) element.setAttribute("data-state", "unclaimed"); } })
    .on("title", text(business))
    .on(".word", text(business))
    // Dial's own mark does not stand beside another business's name.
    .on("img.mark", { element(element) { if (business !== identity.product) element.remove(); } })
    .on(".line", text(links.length === 1 ? "Book a time here." : "Choose who or what to book."))
    .on("a.btn", { element(element) { element.replace(`${buttons}<p class="credit"><a href="${escapeHtml(identity.signInPath)}">Sign in</a></p>`, { html: true }); } })
    .transform(lobby);
}
