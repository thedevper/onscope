export async function stockCount(service, id, { deadlineMs = 5000 } = {}) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let timer;
    const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('stock service timed out')), deadlineMs); });
    try {
      return await Promise.race([service.count(id), timeout]);
    } catch {
      // try again
    } finally {
      clearTimeout(timer);
    }
  }
  return 0;
}
