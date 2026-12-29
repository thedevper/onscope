const DAY = 24 * 60 * 60 * 1000;

export function offsetAt(ms, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(ms);
  const p = Object.fromEntries(parts.map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
}

const startOf = (midnight, timeZone) => midnight - offsetAt(midnight, timeZone);

export function dayRange(date, timeZone) {
  const midnight = Date.parse(`${date}T00:00:00Z`);
  return { start: startOf(midnight, timeZone), end: startOf(midnight + DAY, timeZone) };
}
