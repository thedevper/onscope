const DEFAULTS = { title: '', due: null, owner: null, tags: [], done: false };

export function createTask(store, id, fields) {
  store.set(id, { ...DEFAULTS, ...fields, id });
  return store.get(id);
}

export function updateTask(store, id, patch) {
  if (!store.has(id)) throw new Error(`no task ${id}`);
  store.set(id, { ...store.get(id), ...patch, id });
  return store.get(id);
}
