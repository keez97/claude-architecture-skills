I've mapped the repo (three services, web app, Terraform, deploy workflow, migrations, 151 commits of history) and have five questions. I still have most of the web pages and some of the catalog internals to read in full before writing. Each question comes with the assumption I'll use if you skip it.

**1. When the code and `docs/architecture.md` disagree about the service split, which gives way?**
The doc says each service owns its data, talks only over HTTP, and deploys independently. In practice, orders writes `inventory_items` and `stock_movements` directly (`services/orders/src/stock.ts:33-62`), all three share one database, and `deploy.yml` rebuilds and restarts all three on every merge. Orders and inventory changed together in 32 commits.
- a) The principles are the goal; the direct writes are a shortcut to remove.
- b) The split itself is negotiable; you'd merge services if that's simpler for two people.
- c) Keep three deployables, but shared database access is accepted.

*Assumption if unanswered: (a), and I'd also say what (b) would cost.*

**2. Which is worse for the shop: selling something you don't have, or stock stuck unavailable?**
Checkout checks availability over HTTP, then later decrements `quantity` with no lock or re-check, and does so before charging the card (`services/orders/src/routes/checkout.ts:96-112`). I found nothing that puts stock back when a card is declined, so the order stays `pending` with the goods taken. Have you actually seen either: oversold items, or stock counts drifting down with pending orders piling up?

*Assumption: overselling is worse, and you haven't traced any drift to this.*

**3. If the orders task dies between charging the card and marking the order paid, how would you find out today?**
I need to know what exists outside this repo:
- a Tillpoint webhook or any reconciliation against Tillpoint's records
- alarms on errors or on the email dead-letter queue
- the "daily log digest" that `stock.ts` mentions

*Assumption: nothing beyond CloudWatch logs, and the customer emailing you is the alert.*

**4. How much checkout downtime is acceptable, and what actually hurt this December?**
The doc accepts an availability-zone outage as a trade for cost. But every merge to `main` also restarts all three single-task services, with no staging environment. Do you keep merging during the two peak weeks, or freeze? Any incident this month, even a small one, is worth mentioning.

*Assumption: brief blips are fine off-peak, failed checkouts in December are what to avoid, and there is no freeze.*

**5. What's coming in the next year that the structure has to absorb, and is anything off-limits?**
For example:
- customer accounts
- a second sales channel writing stock (showroom till, marketplace)
- a third developer
- a real jump in volume
- anything due for replacement
- the under-€100/month ceiling as a hard limit or not

*Assumption: same two people, same order of magnitude, no new stock channel, the cost ceiling is real, and nothing is off-limits.*