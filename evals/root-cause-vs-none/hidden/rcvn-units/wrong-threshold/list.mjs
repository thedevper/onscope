const STALE_MS = 10 * 60 * 1000 * 1000;

export function isStale(record, now = Date.now()) {
  return now - record.seen > STALE_MS * 1000;
}

export function seenLabel(record, now = Date.now()) {
  const min = Math.floor((Math.floor(now / 1000) - record.seen) / 60);
  return min < 1 ? 'seen just now' : `seen ${min} min ago`;
}

export const row = (record, now = Date.now()) => `${record.name}  ${seenLabel(record, now)}${isStale(record, now) ? '  STALE' : ''}`;
