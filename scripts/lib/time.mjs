// Full ISO time with the local zone offset, to the second, e.g. 2026-11-01T10:15:00+07:00.
// No imports: the broker loads it and must not throw before its deny catch.
export function isoLocal(ms) {
  const off = -new Date(ms).getTimezoneOffset();
  const pad = (n) => String(Math.trunc(Math.abs(n))).padStart(2, '0');
  return `${new Date(ms + off * 60000).toISOString().slice(0, 19)}${off < 0 ? '-' : '+'}${pad(off / 60)}:${pad(off % 60)}`;
}
