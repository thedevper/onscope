export function createAutosave(store, { delayMs = 500 } = {}) {
  let text = '';
  let saved = '';
  let timer = null;
  let last = Promise.resolve();

  // One write at a time, each with the newest text at its start.
  function save() {
    const run = last.then(async () => {
      if (text === saved) return;
      const writing = text;
      await store.write(writing);
      saved = writing;
    });
    last = run.catch(() => {});
    return run;
  }

  return {
    edit(next) {
      text = next;
      clearTimeout(timer);
      timer = setTimeout(() => save().catch(() => {}), delayMs);
    },
    async close() {
      clearTimeout(timer);
      await save();
    },
  };
}
