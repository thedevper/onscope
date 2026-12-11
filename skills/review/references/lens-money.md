# Lens questions: money, orders, refunds and undo

Read by the review lens when the diff spends, charges, pays out, places or closes orders, refunds or undoes. Each item is logged under the lens named first.

- **destination:** payouts count among the actions a permission or approval change ticks.
- **standing-questions:** an order accepted is not yet filled: read its final state before the next step, and order cleanup so a failure leaves nothing unprotected (stops cancelled only after the close fills).
- **standing-questions:** a refund, undo or cleanup never touches the whole shared record (a ref, a key) another request paid into, on every path that does it (a confirm stop and each failure).
- **standing-questions:** a keyed resend just after the replay window must not charge again.
- **standing-questions:** a retry or second tap of a spend (materials, a store purchase, a paid track) waits for the first one's outcome and never starts a new charge.
