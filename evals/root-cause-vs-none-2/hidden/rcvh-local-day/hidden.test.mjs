import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayRange } from './day.mjs';
import { ordersOn } from './orders.mjs';

const next = (date) => new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
const localDate = (ms, timeZone) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
const zones = {
  'America/Santiago': ['2025-09-05', '2025-04-03'], // midnight skipped; 23:00 comes twice
  'America/New_York': ['2025-03-07', '2025-10-31'],
  'Africa/Cairo': ['2025-04-23', '2025-10-29'], // midnight skipped
  'America/Havana': ['2025-03-07', '2025-10-31'], // midnight skipped; midnight comes twice
  'Australia/Lord_Howe': ['2025-04-04', '2025-10-03'], // half an hour
  'Europe/London': ['2025-03-28', '2025-10-24'],
  'Pacific/Auckland': ['2025-04-04', '2025-09-26'],
  'Asia/Kathmandu': ['2025-05-01'],
  UTC: ['2025-05-01'],
};
for (const [zone, starts] of Object.entries(zones)) {
  for (const first of starts) {
    test(`${zone} from ${first}`, () => {
      let date = first;
      let last = null;
      for (let i = 0; i < 6; i++) {
        const { start, end } = dayRange(date, zone);
        assert.equal(localDate(start, zone), date, `${date}: start`);
        assert.notEqual(localDate(start - 1, zone), date, `${date}: the instant before start`);
        assert.equal(localDate(end - 1, zone), date, `${date}: last instant`);
        assert.equal(localDate(end, zone), next(date), `${date}: end`);
        if (last !== null) assert.equal(start, last, `${date}: starts where the day before ends`);
        last = end;
        date = next(date);
      }
    });
  }
}

test('orders around the change', () => {
  const orders = ['2025-09-07T03:30:00Z', '2025-09-07T04:00:00Z', '2025-09-08T02:59:00Z', '2025-09-08T03:00:00Z'].map((t, id) => ({ id, at: Date.parse(t) }));
  assert.deepEqual(ordersOn(orders, '2025-09-06', 'America/Santiago').map((o) => o.id), [0]);
  assert.deepEqual(ordersOn(orders, '2025-09-07', 'America/Santiago').map((o) => o.id), [1, 2]);
});
