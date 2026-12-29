const DAY = 24 * 60 * 60 * 1000;

export function offsetAt(ms, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(ms);
  const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

// The first instant whose local date is at or after the UTC day that starts at `midnight`.
function firstInstant(midnight, timeZone) {
  let before = midnight - 2 * DAY;
  let at = midnight + 2 * DAY;
  while (at - before > 1) {
    const mid = Math.floor((before + at) / 2);
    if (mid + offsetAt(mid, timeZone) >= midnight) at = mid; else before = mid;
  }
  return at;
}

export function dayRange(date, timeZone) {
  const midnight = Date.parse(`${date}T00:00:00Z`);
  return { start: firstInstant(midnight, timeZone), end: firstInstant(midnight + DAY, timeZone) };
}
