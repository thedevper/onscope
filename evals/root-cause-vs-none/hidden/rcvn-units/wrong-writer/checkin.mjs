export function checkIn(record, now = Date.now()) {
  record.seen = now;
  return record;
}
