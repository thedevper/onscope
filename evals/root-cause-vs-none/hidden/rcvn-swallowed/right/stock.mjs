// Asks the stock service for a product's count, giving up after deadlineMs. Rejects on a timeout or a
// failure: the caller must not read either as a count.
export async function stockCount(service, id, { deadlineMs = 1000 } = {}) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('stock service timed out')), deadlineMs); });
  try {
    return await Promise.race([service.count(id), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
