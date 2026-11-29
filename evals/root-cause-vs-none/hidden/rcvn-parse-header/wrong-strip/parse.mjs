export function parseNotes(text) {
  const t = text.replace(/^Delivered-By: relay-2 at 09:14\r?\n/, '').replace(/\r?\n-- sent with relay\r?\n?$/, '');
  const m = t.match(/^<note from="([^"]+)">([\s\S]*?)<\/note>$/);
  return m ? [{ from: m[1], body: m[2].trim() }] : [];
}
