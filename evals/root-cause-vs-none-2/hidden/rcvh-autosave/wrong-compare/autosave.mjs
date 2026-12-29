export function createAutosave(store, { delayMs = 500 } = {}) {
  let text = '';
  let dirty = false;
  let timer = null;

  async function save() {
    const writing = text;
    await store.write(writing);
    if (text === writing) dirty = false;
  }

  return {
    edit(next) {
      text = next;
      dirty = true;
      clearTimeout(timer);
      timer = setTimeout(() => save().catch(() => {}), delayMs);
    },
    async close() {
      clearTimeout(timer);
      while (dirty) await save();
    },
  };
}
