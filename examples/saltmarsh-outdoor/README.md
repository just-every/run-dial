# Saltmarsh Outdoor Co.

Saltmarsh is a fictional online retailer. Its Rockland, Maine warehouse has
one fitting bench, staffed Tuesday through Friday from 1 to 4 p.m. Eastern.
Customers book a half-hour visit to fit gear or collect an order. The crew
needs a category and at least 24 hours’ notice to stage the right equipment.
The example addresses and location details are fictional.

## Apply to a fresh local install

From the checkout root, copy [the public brand](public-brand.json) into
the owner configuration. If adapting an existing installation, merge the
values into its own file after reviewing its current branding.

```sh
cp examples/saltmarsh-outdoor/public-brand.json src/ext/public-brand.json
rer dev
```

1. Open the private dev sign-in link. Under **Host profile**, save the name,
   handle, wording and time zone in [profile.json](profile.json).
2. In **Settings**, select **Check sender**. The local development sender
   works without a provider account and suppresses mail.
3. Create an event type named **Warehouse gear visit**, with slug
   `warehouse-gear-visit`, length **30 minutes**, and location **In person**.
   Use the description, public location label and private arrival
   instructions in [event.json](event.json). Set the event color to
   `#20584d`.
4. Add the required dropdown **What gear should we get ready?** using
   the three labels and saved values in the event file. Use the event's own
   hours, the selected days and the **1440** minute notice from
   [Adapting Dial](../../docs/customizing.md#change-a-scheduling-rule).
   Use the event's actions menu to turn off alternative requests.
5. Publish the event, use **Copy link**, then select **Finish setup**.
   The link path is `/book/saltmarsh-outdoor/warehouse-gear-visit`.

The JSON files are also request bodies for a signed-in operator.
Send `profile.json` with `PATCH /api/app/profile` and `event.json` with
`POST /api/app/event-types`, once on a fresh install. The event body
supplies a stable question key and all scheduling values. Use the UI to
check the sender, publish, copy the link and finish setup.

## Check a customer visit

Open the event as a guest, confirm that slots are at least 24 hours away,
and book using **Hiking packs**. In **Bookings**, select **Warehouse gear
visit**, the gear question, and **Hiking packs** as the answer. The row shows
the category. The downloaded CSV includes `hiking_packs` under
`choiceAnswer`. Selecting **Paddling and PFDs** excludes that booking.

The Worker test below reads this example's profile and event files. It
uses a synthetic mail provider and checks public and operator creation,
required and invalid choices, matching rows, CSV output, and private
question refusal.

```sh
node --test tests/booking-choice-report.test.mjs
```
