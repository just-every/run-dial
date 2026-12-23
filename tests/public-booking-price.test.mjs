import assert from 'node:assert/strict';
import { contract } from './contract.mjs';
import { seedEvent } from '../src/core/features/public-booking/ui/document-seeds.ts';

contract('PAY-001', 'the page where a customer picks a time keeps the price the server sent, and drops one it cannot read', () => {
  const profile = { handle: 'host', name: 'Host', title: '', biography: '', timezone: 'UTC', focusAreas: [], socialProof: [] };
  const eventType = { slug: 'lesson', title: 'Lesson', description: '', color: '#000000', locationLabel: 'Online', bookingHorizonDays: 60, durationMinutes: 60, alternativeRequestsEnabled: false, questions: [] };
  const shown = price => seedEvent({ profile, eventType: { ...eventType, ...(price ? { price } : {}) } }, 'host', 'lesson').eventType.price;
  const price = { amountCents: 6000, durationPrices: [{ durationMinutes: 30, amountCents: 3500 }], currency: 'usd' };
  assert.deepEqual(shown(price), price);
  assert.equal(shown(undefined), undefined, 'a free event names no price');
  assert.equal(shown({ ...price, amountCents: '6000' }), undefined);
  assert.deepEqual(shown({ ...price, currency: 'eur' }), { ...price, currency: 'eur' });
  assert.equal(shown({ ...price, currency: 'jpy' }), undefined);
});
