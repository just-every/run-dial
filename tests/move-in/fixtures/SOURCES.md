# Public format references

- https://developer.calendly.com/api-docs/calendly-api/users/get-current-user
- https://developer.calendly.com/api-docs/calendly-api/event-types/list-event-types
- https://developer.calendly.com/api-docs/calendly-api/event-types/get-event-type
- https://developer.calendly.com/api-docs/calendly-api/availability/list-user-availability-schedules
- https://developer.calendly.com/api-docs/calendly-api/availability/get-event-type-availability
- https://developer.calendly.com/api-docs/calendly-api/scheduled-events/list-scheduled-events
- https://developer.calendly.com/api-docs/calendly-api/scheduled-events/list-event-invitees
- https://developer.calendly.com/docs/api-guides/view-event-type-and-user-calendar-availability-data
- https://calendly.com/help/how-to-fine-tune-your-availability-settings
- https://calendly.com/help/tracking-and-reporting
- https://developers.cloudflare.com/d1/platform/limits/

# Assumptions and decisions

These are hand-authored synthetic responses, dated in 2027, checked with an explicit
2027-01-01 as-of instant. They are not captured from an account. Expected files
were written from the fixture narrative, independently of the importer.

These older samples omit the start increment and before/after buffers in the current event-type API. Dial copies supported values when supplied and reports defaults for missing settings. Membership buffered start/end instants do carry each booked
occurrence's actual occupied interval and are retained. No unsupported scheduling
setting is invented in the source fixtures.

Schedule association comes from event_type_availability_schedules, not a guessed
event-type field. User schedules alone do not establish association. Missing
association is reported and requires configuration in Dial. Multiple associated
hosts, groups, polling and ad hoc meetings cannot become a single-host event.

The documented API uses kind=solo, type=StandardEventType, pooling_type and a
boolean secret visibility field; it uses string/text/single_select/multi_select
question types. Existing scheduled-event duration comes from actual start/end
instants, not the event-type's current duration.

Public help establishes that CSV exports exist, but the reviewed help pages do
not specify a complete stable column and value schema for a saved scheduled-event
export. No CSV booking path is implemented. Save API responses instead.

Source URI identifiers use the documented API origin with synthetic identifiers.
All invitee addresses, destination URLs and phone numbers are reserved examples.
URLs that can cancel or reschedule source bookings are retained only in private
exact originals and normalized booking source. Dial never invokes them or presents
them as its manage capabilities. Capturing a response retains its whole envelope.
Erasure explicitly withdraws all raw pages in affected jobs, including composite
invitee/event pages, and preserves only normalized non-erased peers and job progress.

## Cedar Bridge Services organization

Cedar Bridge is a fabricated 24-person services firm as of December 2, 2026.
`cedar-bridge/` contains raw response envelopes with a Dial custody manifest.
Its membership and invitation records use the documented
[organization membership](https://developer.calendly.com/api-docs/calendly-api/organizations/list-organization-memberships)
and [organization invitation](https://developer.calendly.com/api-docs/calendly-api/organizations/list-organization-invitations)
formats. The other files use the response formats listed above.

The fixture includes 24 schedules, 7 event types, 8 schedule associations,
48 scheduled events across two pages, and 49 invitees. An accepted invitation
references an already active admin. Pending and declined invitations have no
membership. One event type is inactive and another is absent after deletion.
Two hosts use the same personal event slug and a returning client has three
distinct scheduled events. The responses include Unicode, multiline long text,
several invitee zones, a closed date, canceled meetings, two group attendees,
and links in rich description and location instructions. All addresses use
example.com. No response came from a live account.
