export function createEvents(shop) {
  const done = new Set();
  return function onEvent({ id, type, order, lines }) {
    if (done.has(id)) return;
    if (type === 'pay') shop.pay(order);
    else if (type === 'ship') shop.ship(order, lines);
    else if (type === 'cancel') shop.cancel(order);
    else if (type === 'giveBack') shop.giveBack(order, lines);
    else throw new Error(`unknown event ${type}`);
    done.add(id);
  };
}
