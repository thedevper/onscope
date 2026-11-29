const STALE_MS = 10 * 60 * 1000; // no check-in for 10 minutes

// record.seen is in seconds (checkin.mjs); now is in milliseconds.
export function isStale(record, now = Date.now()) {
  return now - record.seen * 1000 > STALE_MS;
}

export function seenLabel(record, now = Date.now()) {
  const min = Math.floor((Math.floor(now / 1000) - record.seen) / 60);
  return min < 1 ? 'seen just now' : `seen ${min} min ago`;
}

export const row = (record, now = Date.now()) => `${record.name}  ${seenLabel(record, now)}${isStale(record, now) ? '  STALE' : ''}`;
