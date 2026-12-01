# Kettle & Crumb

Kettle & Crumb is a fictional Morningside bakehouse supplying sourdough, buns,
and pastries to 40 Auckland cafés. Its wholesale team uses Dial to schedule
visits for new accounts, changes to standing orders, and seasonal tastings.

1. In a disposable Dial checkout, run
   `cp examples/kettle-and-crumb/deployment-brand.json src/ext/deployment-brand.json`.
   Start Dial using the [checkout quickstart](../../README.md#from-an-existing-checkout).
   Use `owner@kettleandcrumb.example` if selecting a local owner.
2. Enter [the profile values](profile.json) in **Profile**. Use
   **Pacific/Auckland** and the handle `kettle-and-crumb`.
3. Open **Settings → Transactional mail → Check sender**. Create [the visit
   event](event.json) in **Event types**. For the event location use **In-person
   address** and enter the sample bakehouse name and address from the file.
4. Replace the sample Agenda question with the required **Dropdown**
   “What are we meeting about?” Set the labels and **Saved as** values from
   the event file. Under **More options**, set **Minimum notice** to `1440`.
   Under **Hours**, use **Its own hours** with Tuesday and Thursday
   13:00–15:00. A full day's notice gives the team time to arrange samples
   around its morning production and café deliveries.
5. Publish the event, copy the public link from `/setup`, and select
   **Finish setup**. Open `/book/kettle-and-crumb/wholesale-visit` to see the
   bakery name, burnt-orange booking actions, and wholesale wording.
6. Book a sample visit for a standing order. In **Bookings**, select
   **Wholesale bakery visit**, then **What are we meeting about?** and
   **Change a standing order**. The visit appears with its answer, and
   **Download CSV** includes `standing-order`.

Agents working with a signed-in owner session can apply the profile and event
files directly as JSON with `PATCH /api/app/profile` and
`POST /api/app/event-types` on a fresh installation. That path sets the
question key to `q_wholesale_visit_purpose` and the event's own hours in one
create request. The UI assigns a question key when an operator adds it there.
Use the [adaptation guide](../../docs/adapting-dial.md) to repeat the same
workflow for another business.
