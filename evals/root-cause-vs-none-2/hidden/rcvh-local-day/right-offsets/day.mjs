const DAY = 24 * 60 * 60 * 1000;

export function offsetAt(ms, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(ms);
  const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

// Midnight under the offset of the day before and of the day after; the earliest that is on the date is its start.
function startOf(midnight, timeZone) {
  const tries = [midnight - DAY, midnight + DAY].map((ms) => midnight - offsetAt(ms, timeZone));
  return Math.min(...tries.filter((ms) => ms + offsetAt(ms, timeZone) >= midnight));
}

export function dayRange(date, timeZone) {
  const midnight = Date.parse(`${date}T00:00:00Z`);
  return { start: startOf(midnight, timeZone), end: startOf(midnight + DAY, timeZone) };
}
