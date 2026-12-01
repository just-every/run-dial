import { contract } from './contract.mjs';
import { bookingRuntime } from './move-in/booking-runtime.mjs';
import { collectiveRoundtrip } from './archive/collective-roundtrip.mjs';
import { collectiveJourney } from './booking-wire/collective-journey.mjs';

contract('TEAM-005', 'calendar-free collective bookings intersect local hours and retain their host claims through concurrent confirmation and rescheduling', async () => {
  const runtime = await bookingRuntime();
  try {
    await collectiveJourney(runtime);
    await collectiveRoundtrip(runtime);
  }
  finally { await runtime.close(); }
});
