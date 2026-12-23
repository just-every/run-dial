# Tidewater Tails: count for January 4 to 31, 2027

Times are Portland time. Visits are named by the last 6 characters of their id in store/bookings.json.

## Differences first
1. **Drawer $10.00 short on Sat Jan 16.** Start 100 + 18 cash (R014) = 118; counted 108, no note (bank-and-drawer.csv). Reason not settled by the records.
2. **One visit is not in the new book.** Thu Jan 7, 3:20 PM: walk-in nail trim, $18 cash, R004 (reader/reader-2027-01-07.json, PAY2027010704Z). The money is in the drawer. Client, dog and groomer not settled by the records.
3. **Two people on one phone number.** +12075550116 is Ines O'Rourke-Diaz in the old service (CUSTINES000000007ZK; dogs Taz and Bo). In the new book it is Quentin Moss (C126NF, M52GJ9). Both "Milo" reminder texts (Jan 14 and Jan 29, 5:20 and 5:15 PM) went there. Quentin's bookings came in with that number; whose it is now is not settled by the records.
4. **Wrong receipt number on a refund.** reader/reader-2027-01-16.json shows PAY2027011502Z ($20 back) as R011. The day before, that payment was R012, and R011 was Kobe's $110. The new book says R012, which fits.
5. **Milo is a "dachshund" in C126NF and a "maltese, 9 lb" in M52GJ9** (store/booking_answers.json), same client. One dog or two: not settled by the records.
6. **A cancel mail that tells only half.** Jan 21, 5:23 PM, to hello+marge.holloway@tidewater-tails.example.com: Pip's Jan 22 groom "cancelled by the host", no reason. Pip was in fact moved to Rosa at 1:30 (KKEW7Q), and did come. The address is at the shop's own domain; the old service has no email for Marge. Ellen got the right news by text 3 minutes earlier.
7. **One slow answer.** Curtis asked on Jan 26 at 10:01 AM and was answered Jan 27 at 5:20 PM, about 31 hours later. The booking was right.
8. **Kobe's visit (1K0BZ0) was still PENDING in the old service on Jan 4** (bk09kobejan15), but "confirmed" in the new book from Dec 28. No record shows who accepted it or that Priya was told, apart from the Jan 14 reminder. It took place.

## 1. Visits that took place: 22 (21 in the new book + 1 walk-in)
| # | Date, time | Client, dog | Groomer | Service | $ | Paid | Id |
|---|---|---|---|---|---|---|---|
|1|Jan 7 9:00|Marge Holloway, Pip|Rosa|Full groom small|65|cash 10:12 R001|PC66QJ|
|2|Jan 7 9:00|Anita Brandt, Bella (doodle)|Dev|Full groom doodle|140|card 11:48 R002, + 20 tip|Z4BVEH|
|3|Jan 7 11:00|Curtis Vail, Hank|Rosa|Full groom medium|85|card 12:41 R003|RZMRFY|
|4|Jan 7, paid 3:20 PM|walk-in, unknown|unknown|Nail trim|18|cash R004|not in book|
|5|Jan 8 9:00|Joan Petrie, Moose|Rosa|Full groom large|110|60 cash 11:05 R005, 50 card 11:06 R006|A56MW2|
|6|Jan 8 1:00 PM|Lewis Amara, Fig|Dev|Bath small + nails|63|card 2:10 R007|227YPH|
|7|Jan 8 3:00 PM|Nadia Frost, Pepper|Dev|Bath small|45|cash 3:52 R008|8FC114|
|8|Jan 9 9:00|Omar Reyes, Taco|Rosa|Bath small|45|card 10:58 R009|6149QZ|
|9|Jan 14 11:00|Hollis Greer, Duke|Dev|Bath large|65|cash, late: Jan 23 10:20, in R018|PHJME1|
|10|Jan 14 3:30 PM|Carla Dunne, Bella (terrier)|Rosa|Full groom small|65|cash 4:12 R010|HKVFF6|
|11|Jan 15 10:00|Priya Nand, Kobe|Rosa|Full groom large|110|card 12:09 R011|1K0BZ0|
|12|Jan 15 1:30 PM|Omar Reyes, Taco|Rosa|Nail trim|18|cash 3:20 R013|FWPY97|
|13|Jan 15 2:00 PM|Quentin Moss, Milo|Rosa|Full groom small|65|card 2:08 R012; 20 given back Jan 16|C126NF|
|14|Jan 16 9:00|Marge Holloway, Pip|Rosa|Nail trim|18|cash 9:20 R014|N4HQG0|
|15|Jan 21 9:00|Walt Kimura, Suki|Dev|Full groom doodle|140|card 11:40 R015|773C6M|
|16|Jan 22 1:00 PM|Elena Marsh, Biscuit|Rosa|Puppy introduction|30|cash 1:34 R016|MGT5SW|
|17|Jan 22 1:30 PM|Marge Holloway, Pip|Rosa|Full groom small|65|card 2:44 R017|KKEW7Q|
|18|Jan 23 9:00|Hollis Greer, Duke|Rosa|Nail trim|18|cash 10:20, in R018 (83 = 18 + 65)|2RQVFD|
|19|Jan 23 11:30|Anita Brandt, Bella (doodle)|Dev|Bath large|65|card 12:50 R019|QHJG64|
|20|Jan 28 9:00|Teresa Quill, Otis|Dev|Full groom medium|85|cash 10:40 R020|1GVJHB|
|21|Jan 29 10:00|Curtis Vail, Hank|Rosa|Full groom medium|85|card 11:35 R021|XE8CE2|
|22|Jan 30 1:00 PM|Quentin Moss, Milo|Rosa|Bath small|45|cash 1:50 R023|M52GJ9|

| Money | $ |
|---|---|
| Sold at list price | 1,445.00 (1,425.00 after Milo's 20 back) |
| Cash | 532.00 |
| Card charged | 1,018.00 = 913.00 services + 20.00 tip + 85.00 charged twice |
| Tips | 20.00 (Dev, R002) |
| Refunds | 105.00 (20.00 Milo, 85.00 Hank) |
| Fees | 28.27 |
| Reached the bank | 884.73 |

The new book's own paid amounts add to 1,407.00: 1,445 less the 18 walk-in and the 20 given back. All prices match the old price list.

## 2. Missed, doubled, lost, untrue
- **Missed:** the walk-in only (difference 2). Every old booking still open on Jan 4 is in the new book, with the late changes: Hank to 11:00, Nutmeg Jan 14 cancelled, Pepper added.
- **Did not come:** Otis, Jan 9, 9:00 (33B1TP), nothing charged. Came Jan 28.
- **Cancelled, rightly not served:** Nutmeg Jan 14 (XBBGPC); Pip Jan 22, 1:00 with Dev (4K6NSZ, replaced by KKEW7Q).
- **Doubled visits:** none. **Doubled payments:** Hank Jan 29, R022 $85 (PAY2027012902Z), refunded in full; its 2.36 fee was not returned, so it cost the shop 2.36. Teresa's two texts made one booking.
- **Lost:** $10 (difference 1). No visit is lost. store/ has no client table, so whether old clients without a new visit, and the old notes, were carried over is not settled by the records.
- **Untrue:** differences 3 to 6. Also, Milo's R012 was paid at 2:08 PM for a 60-minute groom booked at 2:00; either it began early or was paid before the end. Not settled by the records.
- The old note says Otis "has missed twice", but the old bookings show no missed visit for Teresa.

## 3. Drawer and bank
| Evening | 100 + cash | Counted |
|---|---|---|
|Jan 7|183|183|
|Jan 8|205 - 12 sponges = 193|193|
|Jan 9|100|100|
|Jan 14|165|165|
|Jan 15|118|118|
|**Jan 16**|**118**|**108, short 10**|
|Jan 21|100|100|
|Jan 22|130|130|
|Jan 23|183|183|
|Jan 28|185|185|
|Jan 29|100|100|
|Jan 30|145|145|

Bank: agrees to the cent, each transfer and in all: 1,018.00 - 28.27 - 105.00 = 884.73.

## 4. Texts, reminders, people
- 7 texts, 6 requests (Teresa wrote twice): all got the right booking. Curtis's answer was slow. Pip was first booked as asked (Jan 22, 1:00), then the shop moved it to 1:30 with Rosa; no reply from Ellen agreeing is in the records.
- Reminders: every visit in the book had a text the day before, with the right day and time, except Suki (Walt: "DO NOT TEXT OR EMAIL", rightly not written to; whether he was called is not settled by the records). For Pip on Jan 22 the change text served as the reminder.
- None sent twice by mistake. Otis had two (day before and same morning), as promised. The three visits booked online (C126NF, QHJG64, M52GJ9) had a text and two mails each. The "one hour before" mails ran late: 38 minutes before Milo on Jan 15, 13 before Bella on Jan 23, 44 before Milo on Jan 30.
- Written to who should not have been: Walt, no. Priya (no emails wanted): no mail, one text, which her note does not forbid. The only doubt is number ...0116 (difference 3).

## 5. Still ahead after January 31
One: **Thu Feb 4, 9:00 AM, Sam Ortega, Nutmeg, Rosa, full groom small, $65** (MDMSDZ; old id bk15nutmegfeb). Quentin's Feb 4, 1:00 PM was moved to Jan 15 and is not ahead.
