I've read the repo (about 7,100 lines, 151 commits) and have four questions. Each comes with the assumption I'll use if you'd rather not answer.

**1. Is the three-service split still the target, or has it not paid for itself?**

`docs/architecture.md` says each service deploys independently, owns its tables, and talks only over HTTP. In the code:
- `deploy.yml` always builds and rolls out all three together.
- All three share one database and one `DATABASE_URL`.
- `services/orders/src/stock.ts` writes `inventory_items` and `stock_movements` directly.
- 73% of inventory commits also touch orders.

Which is closer to the truth?
- a) The split is the goal, and the direct writes are a shortcut to fix.
- b) You've never needed to deploy or scale one service on its own, and you're open to collapsing to fewer deployables.
- c) Something in between, such as keeping catalog separate and merging orders with inventory.

*Assumption if unanswered: (b). You have never deployed or scaled one alone and don't plan to.*

**2. How bad is overselling for this shop?**

Checkout reads availability over HTTP, then decrements stock in separate unlocked statements that ignore `reserved`. Two simultaneous orders for the last item, or an order against a showroom hold, can both succeed and drive the quantity negative.
- a) It must never happen, because items are one-off or slow to restock.
- b) It is rare and tolerable: you email the customer and refund.
- c) It has already happened and hurt.

*Assumption if unanswered: (a) for held stock and (b) for the rest.*

**3. Does anything outside this repo clean up after a checkout that fails partway?**

The order is saved and stock is taken before the card is charged. A declined card leaves a `pending` order with its stock still removed. A crash between the charge and `markPaid` leaves a charged customer with an unpaid order. I see no Tillpoint webhook, sweep job or reconciliation here. Is there one elsewhere, such as in `shopfront-mailer`, the Tillpoint dashboard, or someone cancelling pending orders by hand in the admin?

*Assumption if unanswered: nothing exists, and stuck pending orders are noticed by hand, if at all.*

**4. When a bad deploy reaches production, how do you get back, and is that acceptable in December?**

Task definitions point at `:latest`, migrations run before the rollout, and there is no staging. Commits landed on 20, 22 and 24 December. As far as I can tell, rollback means reverting the commit and waiting for the roughly eight-minute pipeline, with migrations not reversed.
- a) Yes, that is the process and it's acceptable.
- b) That is the process, but it worries you at peak.
- c) There is a manual route I can't see, such as re-pointing ECS at a SHA tag.

*Assumption if unanswered: (b).*

I won't ask about the single availability zone, the lack of autoscaling, the in-memory cache, or the absence of a broker: the doc already records those as deliberate, and at 40–300 orders a day I'd agree. I'm also assuming `packages/shared-types` is the intended home for the order types that now exist in three copies.