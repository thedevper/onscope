export function createAutosave(store, { delayMs = 500 } = {}) {
  let text = '';
  let version = 0;
  let savedVersion = 0;
  let timer = null;
  let running = null;

  async function drain() {
    while (savedVersion < version) {
      const v = version;
      await store.write(text);
      savedVersion = v;
    }
  }
  const save = () => (running ??= drain().finally(() => { running = null; }));

  return {
    edit(next) {
      text = next;
      version++;
      clearTimeout(timer);
      timer = setTimeout(() => save().catch(() => {}), delayMs);
    },
    async close() {
      clearTimeout(timer);
      if (running) await running.catch(() => {});
      await save();
    },
  };
}
