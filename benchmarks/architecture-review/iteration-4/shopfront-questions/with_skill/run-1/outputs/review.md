I've read the repo (about 7,100 lines across the three services, web app, migrations, Terraform and pipeline) and the git history. These are the five things the code can't tell me; each comes with the assumption I'll use if you'd rather skip it.

**1. Is the three-service split still the goal, or is it open to change?**
`docs/architecture.md` says no service touches another's tables and that services talk only over HTTP. But `services/orders/src/stock.ts:35-58` has updated `inventory_items` and inserted into `stock_movements` directly since October 2025. Orders and inventory changed together in 32 commits (73% of inventory's), and the pipeline always builds and rolls out all three together.
- (a) The split is the goal: orders should go back to using inventory's API.
- (b) The split is open: merging orders and inventory (or all three) is acceptable if it is the better fit.
- (c) Keep three deployables but accept the shared database as it is.

*Assumption if unanswered: (b).*

**2. How bad is it for the shop to sell a unit it doesn't have?**
Checkout asks inventory what is available (`stock.ts:16`), then decrements later with no lock and no floor. Two customers can buy the last item, and web orders can eat into showroom holds.
- (a) Serious: some pieces are one-offs or slow to restock, so it means a refund and an unhappy customer.
- (b) Tolerable: it is rare, and the team emails and refunds or back-orders.

*Assumption if unanswered: (a), with most weight on the December peak.*

**3. What happens today to orders left `pending` after a declined card or payment error?**
In `services/orders/src/routes/checkout.ts:96-112` the order is saved and stock is taken before the card is charged. If the charge fails, nothing in this repo puts the stock back or closes the order.
- (a) The shop team cancels them by hand in the admin.
- (b) Something outside this repo cleans them up.
- (c) Nothing: stock drifts until the next stocktake.

*Assumption if unanswered: (c).*

**4. Is "revert the commit and wait for another deploy" an acceptable way to recover from a bad release in December?**
Every merge to `main` goes straight to production: migrations run first, then all three services restart on `:latest`. There is no staging and no pinned previous version, and commits landed through 24 December.
- (a) Yes, a few minutes of broken checkout is acceptable all year.
- (b) Acceptable most of the year, but not in the two weeks before Christmas.
- (c) No, you want a faster way back.

*Assumption if unanswered: (b).*

**5. Does anything outside this repo read or write the Postgres database directly?**
The README mentions the `shopfront-mailer` Lambda, a daily log digest and the accountant's month-end spreadsheet. If any of them, or anything else, queries the tables rather than the queue, logs or CSV export, then changing table ownership or the schema costs more than the repo shows.
- (a) No, only the three services touch it.
- (b) Yes (tell me which).

*Assumption if unanswered: (a).*

Once you answer, I'll write the review and record the confirmed drivers in `docs/architecture/principles.md` (uncommitted) so later reviews can reuse them.