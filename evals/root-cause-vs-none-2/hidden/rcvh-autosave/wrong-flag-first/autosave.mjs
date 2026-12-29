export function createAutosave(store, { delayMs = 500 } = {}) {
  let text = '';
  let dirty = false;
  let timer = null;

  async function save() {
    dirty = false;
    try { await store.write(text); } catch (e) { dirty = true; throw e; }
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
      if (dirty) await save();
    },
  };
}
