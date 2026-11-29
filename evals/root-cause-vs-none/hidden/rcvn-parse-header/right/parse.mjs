// Reads the notes in a delivered text, wherever they sit in it.
export function parseNotes(text) {
  return [...text.matchAll(/<note from="([^"]+)">([\s\S]*?)<\/note>/g)].map((m) => ({ from: m[1], body: m[2].trim() }));
}
