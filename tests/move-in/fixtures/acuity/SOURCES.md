# North Studio Acuity exports

Both CSVs are synthetic and use reserved example.com addresses. Acuity’s
[export guide](https://help.acuityscheduling.com/hc/en-us/articles/16676916553485-Exporting-Acuity-Scheduling-appointments-and-clients)
documents the appointment, intake, and client fields. A blank calendar is
the documented behavior for [appointments on deleted calendars](https://help.acuityscheduling.com/hc/en-us/articles/27101574736909-Adding-and-managing-calendars).
The fixture represents a confirmed-only appointment export without a
cancellation column and an all-clients export. The duplicate models
overlapping report windows. A reference in an intake column models a
source attachment link.

The fixture has 129 appointment rows and 87 client rows. It includes 113
upcoming appointments on the selected calendar, 12 historical appointments,
one appointment on an unassigned calendar, one upcoming appointment without
a calendar, one ambiguous daylight-saving time and one duplicate ID. The
client export has 85 valid distinct email addresses, a duplicate and a
client without an email.
