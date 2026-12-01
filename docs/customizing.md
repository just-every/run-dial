# Adapting Dial to your business

Start a [local checkout](../README.md#run-it-on-your-computer) and sign in
with the private link that `rer dev` prints. The
[Saltmarsh Outdoor Co. example](../examples/saltmarsh-outdoor/README.md)
provides working values for a Maine retailer with a warehouse fitting bench.

## Brand the customer booking flow

- Edit [src/ext/public-brand.json](../src/ext/public-brand.json). Set
  `owner.name` for the booking header and installed lobby, and `description`
  for the public site footer. The optional `theme` object takes all three
  values together. `primary` is the booking action color with white button
  text, `accent` is the background, and `radius` is the CSS corner radius.
  Check text and button contrast on both desktop and mobile.
- In **Host profile**, set the name, handle, biography and time zone. The
  profile and each event type's title, description and public location label
  supply the customer-facing copy on `/book/<handle>` and
  `/book/<handle>/<event-slug>`.
- The public brand file ships to browsers. Put only public values there.
  Transactional email branding uses the separate website look under the
  [agent brand tools](../src/agent-door/brand-tools.ts). The operator shell
  and sign-in theme use Dial's identity.

## Add an invitee category

In **Event types**, open the event and choose **Advanced settings → Questions**.
Add a **Pick one** or **Dropdown** question, mark it **Required**, and set each
option's **Visible label** and **Saved as** value. Keep the saved values stable
so existing bookings still match after you reword labels. Both the invitee
form and **Bookings → Create booking** use the event's questions.

In **Bookings**, choose the event type, select the **Booking question**, then
choose an **Answer** to narrow the list. Selecting **Any answer** shows the
category alongside each booking that has one. **Download bookings CSV**
exports the matching rows across all pages. With a selected question the CSV
adds a `choiceAnswer` column with the stable saved value. The cell is empty
when the answer is missing, was collected as private or predates recorded
answer privacy. Older answers remain on the booking record. The existing
name and email search works alongside the choice filter.

Use **Settings → Custom fields** for operator-only notes on existing
records. These annotations have their own storage and are preserved by
the [whole-install archive](../README.md#export-and-restore). The
Bookings choice filter and CSV accept only a non-private Pick one or Dropdown
question from the selected event type. Marking a question **Keep this answer
out of links** removes it from reporting. Clearing that setting allows new
answers to be reported while previously collected private answers stay out.
Ordinary CSVs keep their existing columns.

Use the whole-install archive to transfer a Dial installation with its
questions and answers. The booking report CSV lacks the event, availability
and location inputs required by the [scheduler move-in templates](importing.md).
If you carry data from a report into the booking template, map the category
into the template's `answers` JSON with a question label, answer and position.
Leaving it as a separate `choiceAnswer` column makes move-in list it as a loss.

The same reporting interface is available to a signed-in operator through
`GET /api/app/bookings` and `GET /api/app/reports/bookings.csv`. Send the
selected `eventTypeId` and its stable `choiceQuestion` key. Add `choiceValue`
for an exact match on the saved value. A missing event, a private question,
or a question of the wrong type is refused. The CSV quotes cells and
neutralizes spreadsheet formulas.

## Change a scheduling rule

Open the event and choose **Hours → When it can be booked → Minimum notice
(minutes)**. The new-event default is 240 minutes. A warehouse that needs a
day to stage equipment can set 1440 minutes on its fitting event. Separate
date and hours settings control when staff are available. Dial enforces
minimum notice when offering slots and when accepting a booking. An operator
can explicitly override notice and horizon when creating a booking.

Publish an in-person event with a saved location, open hours and a checked
mail sender. A disconnected calendar works for this location type. A
connected calendar that fails its checks blocks publication or availability.
Local dev verifies the development sender and suppresses sends.

## Verify the adaptation

Open the public profile and event in a guest browser. Confirm the brand,
wording, offered times and required question. Create a booking, then find and
export it from the operator workspace. Stop dev before running `rer build`
or `rer verify`. Keep business-owned source settings and event configuration
in your change history so future updates can be checked against them.
