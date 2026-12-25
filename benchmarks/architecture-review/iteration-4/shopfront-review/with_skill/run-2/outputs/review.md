# Architecture review: Shopfront (whole repo)

## Verdict

The size of the system is right for two people and 300 orders a day, and most of the documented decisions hold up. You will have problems next season in two places.

- **Checkout:** it moves money and stock in five separate steps with nothing to undo or reconcile them. Every declined card permanently removes stock, and two customers can buy the same last unit.
- **Production database:** it is open to the internet and its password is committed to the repo. Fix this one this week, not next season.

The three-service split is costing you more than it gives. The code has already abandoned it where it matters, which is where the checkout problems come from.

## Basis

- **Depth:** I read all the backend, infrastructure, pipeline and migration code, and the web app's data, state and checkout code. I did not read the web's presentational components or the admin pages line by line.
- **History:** 151 commits over 12 months.
- **Nothing was run:** these findings come from reading code, not from observing production.
- **Principles file:** I wrote the drivers and assumptions to `docs/architecture/principles.md` (uncommitted) so you can correct them.

Assumptions, since you were unavailable:

1. The top driver is that a customer is never charged without a paid order, never twice, and never a different amount from the one shown.
2. Overselling is not tolerable, and stock lost to failed orders matters.
3. `infra/terraform/terraform.tfvars` holds the live database password.
4. "Three independently deployable services" is a means, not a goal you are attached to.
5. Tillpoint offers webhooks or a way to look up a charge by reference.
6. "Next busy season" is December 2027, so you have months, not days.

## Findings

### F1 · The production database is reachable from the internet and its password is in git — confidence: high

- **Evidence:**
  - `infra/terraform/main.tf:138-143` opens port 5432 to `0.0.0.0/0`.
  - `infra/terraform/main.tf:181` sets `publicly_accessible = true`.
  - `infra/terraform/terraform.tfvars:6` contains `db_password` in plain text; the file is tracked.
- **Why it matters:** anyone who can read the repo, or any clone of it, can connect to the database holding every customer's name, address, email and order.
- **Likely cause:** the pipeline runs `psql` migrations from GitHub's runners (`.github/workflows/deploy.yml:51-56`), so the database has to be reachable from outside.
- **Recommendation:**
  1. Rotate the password now and supply it outside git (`TF_VAR_db_password`, or let RDS manage it).
  2. Run migrations as a one-off ECS task inside the VPC.
  3. Then restrict the database security group to the services' group and turn off public access.
- **Cost / risk:** one new pipeline step and a small migration image. The old password stays in git history, so rotation is the part that counts.
- **Not verified:** whether the committed value is the live one.

### F2 · Declined cards leak stock, last units can be sold twice, and a customer can be charged with no paid order — confidence: high

- **Evidence:** `services/orders/src/routes/checkout.ts:96-117` runs create order, take stock, charge, mark paid and count the discount as five separate steps, with no transaction around them and no compensation.
  - **Declines:** a 402 from Tillpoint (`services/orders/src/clients/payments.ts:39-42`) throws after stock is taken. The order stays `pending` and the stock stays gone. The only background job expires showroom holds (`services/inventory/src/jobs.ts`); nothing sweeps pending orders.
  - **Overselling:** availability is read over HTTP (`services/orders/src/stock.ts:16-30`), then decremented unconditionally (`stock.ts:35`). There is no lock and no `quantity >= 0` constraint (`db/migrations/002_inventory.sql`). Two checkouts for the last unit both pass.
  - **Charged but unpaid:** if `markPaid` fails after the charge, the customer gets a 500 and the order stays pending. The idempotency key is `order-<id>`, so a retry creates a new order and a new key, and can charge a second time.
  - **No timeouts:** none of the three outbound `fetch` calls in `services/orders/src/clients/` sets one. A hanging Tillpoint call lets the customer see a gateway error while the charge still goes through.
- **Why it matters:** drivers 1 and 2. Declines are routine, so stock drifts down all through December until someone cancels pending orders by hand.
- **Recommendation:**
  1. Insert the order and decrement stock in one transaction, with `WHERE quantity - reserved >= $n`; fail the checkout if any row is not updated.
  2. On a decline, mark the order cancelled and return the stock in one transaction.
  3. Add `AbortSignal.timeout` to the three clients.
  4. Add a sweep for orders pending longer than a few minutes: ask Tillpoint whether `order-<id>` was charged, then mark paid or cancel and restock.
- **First step:** items 1 and 2, which touch only `stock.ts`, `db.ts` and `checkout.ts`.
- **Cost / risk:** this is your most-changed file (28 commits) and it has no tests. Write a checkout test against a real Postgres first.
- **Not verified:** Tillpoint's lookup and webhook capabilities, and how its idempotency behaves.

### F3 · The three-service split is not real, and the gap is where F2 comes from — confidence: high (evidence), medium (recommendation)

- **Evidence:**
  - Orders writes inventory's tables directly (`services/orders/src/stock.ts:35-58`), against principles 2 and 3 in `docs/architecture.md`.
  - It does so with weaker rules than inventory's own code, which locks the row and respects held stock (`services/inventory/src/adjustments.ts:11-40`).
  - Every merge builds and rolls out all three services (`.github/workflows/deploy.yml:62-74`) from one database and one migration set.
  - All three run at the same size with `desired_count = 1` (`infra/terraform/main.tf:370-376`), so nothing is scaled separately.
  - Orders and inventory changed together in 32 commits, 73% of the quieter one's; 22% of commits touch three or more modules.
  - `http.ts` is byte-identical in all three services.
- **Why it matters:** driver 3. You pay for a distributed system (three tasks that must all be up for checkout, calls routed out through the public load balancer, duplicated plumbing) and get none of its benefits. The one operation that needs atomicity straddles the boundary.
- **Recommendation:** drop the principle, not the code. Make it one deployable service with three modules (catalog, orders, inventory), each still owning its tables, with stock changes going through one function in the inventory module.
- **First step:** move `takeStock` and `returnStock` behind inventory's locked functions; this is the same work as F2. Then mount the three routers in one process and point the three load balancer rules at one target group. The web app does not change.
- **What would change my answer:** measured evidence that catalog traffic starves checkout. In that case run the same image as two ECS services.
- **Cost / risk:** one Dockerfile, the Terraform `services` map, and the three `index.ts` files. Do it in a quiet month.

### F4 · A customer can be charged a different total from the one the checkout page showed — confidence: high (mechanism)

- **Evidence:**
  - `web/src/store/shopStore.ts:29-76` persists product records, including prices, to localStorage with no expiry.
  - `web/src/pages/CheckoutPage.tsx:99` computes the displayed total from those copies.
  - The request sends only product ids and quantities (`CheckoutPage.tsx:136-143`); the server charges the current catalog price.
- **Why it matters:** driver 1. Someone who filled a basket during a promotion and pays after it ends sees the old total and is charged the new one. Re-pricing on the server is correct; what is missing is telling the customer.
- **Recommendation:** send the displayed `totalCents` with the checkout request and reject with a 409 when the server's total differs.
- **First step:** refresh basket products on the cart and checkout pages using the existing `POST /api/catalog/products/lookup`.
- **Cost / risk:** two web files and one schema field. Low.

### F5 · Only one laptop can change the infrastructure, and nobody is told when checkout fails — confidence: high

- **Evidence:**
  - `infra/terraform/main.tf:1-10` has no backend block, so state is a local file on Niamh's machine (`.gitignore` excludes `*.tfstate`).
  - Task definitions use `:latest` (`main.tf:333`) and the pipeline forces a redeploy, so rolling back means reverting and waiting for another full run.
  - There are no alarm resources anywhere in `infra/terraform`.
  - One IAM role with `s3:*`, `sqs:*` and `secretsmanager:*` on everything serves all three services (`main.tf:266-271`).
- **Why it matters:** driver 3. If that laptop is lost, the state is gone and Tomás cannot apply anything. On a December evening you would learn of a checkout outage from customers.
- **Recommendation, in this order:**
  1. Move state to an S3 backend with locking.
  2. Add two alarms that email you: 5xx responses on the orders target group, and any message on the email dead-letter queue.
  3. Deploy by commit SHA so rollback means re-pointing to the previous image.
  4. Narrow the IAM policy to the images bucket, the one queue and the three secrets.
- **Cost / risk:** each is small and independent. Item 3 needs the task definition's image to be owned by either Terraform or the pipeline, not both.

### F6 · The order shape is maintained by hand in three places and has already drifted — confidence: high

- **Evidence:**
  - `Order` is defined in `packages/shared-types/src/index.ts:97`, `services/orders/src/types.ts:24` and `web/src/types/order.ts:24`.
  - Neither orders nor web imports the shared package.
  - The three files changed together in 8 to 9 commits, every time one of them changed.
  - The web copy lacks `discountCents` and `discountCode`.
- **Why it matters:** driver 3. Every order field costs three edits, and a forgotten one is silent.
- **Recommendation:** have orders and web import from `@shopfront/shared-types` and delete the two copies.
- **Cost / risk:** the orders Dockerfile needs `COPY packages`, as inventory's already has. Low.

## Suggested order

1. **F1, this week.** It is an exposure today and does not depend on anything else.
2. **F5 state backend and alarms.** Half a day's worth of risk removed, and the alarms will show whether F2's fixes work.
3. **F2 steps 1 to 3,** with a checkout test first. This is the main protection for next December.
4. **F4.** Small, and it touches the same request.
5. **F2 step 4 (the sweep).**
6. **F3 merge,** in a quiet month and well before autumn. Its first step is already done by F2.
7. **F6,** whenever someone next adds an order field.

## Deliberately not recommending

- **Multi-AZ, autoscaling, a second task:** your documented trade-off is sound at this volume.
- **A message broker or outbox for email:** the dead-letter queue and an alarm on it are enough.
- **Redis:** the in-process cache with clear-on-edit is right for one task.
- **Customer accounts or per-user admin logins:** fine for three staff, though see the first item under "Noticed in passing".
- **A staging environment:** a checkout integration test buys more for less.
- **Private subnets with a NAT gateway:** public subnets with tight security groups are fine and cheaper.
- **Unifying the web's three fetching styles** (React Query, `useApi`, raw `fetch`): it is inconsistent but not hurting anything.

## Worth preserving

- Server-side re-pricing, with the lookup endpoint that bypasses the cache (`services/catalog/src/routes/products.ts:45-53`).
- Inventory's locked, transactional adjustments and holds. This is the pattern checkout should use.
- Guarded status transitions (`moveOrder` and `canMove`), and idempotency keys on charges and refunds.
- Additive, forward-only migrations with a tracking table.
- The pipeline's concurrency group, and publishing the web app only after the services are stable.
- The email dead-letter queue.

## Noticed in passing

- **SQL injection:** `services/orders/src/routes/orders.ts:44` puts the `status` query parameter straight into SQL. It is behind the shared admin token, but fix it.
- **Discount limits:** `max_uses` is checked before payment and counted after, so a limited code can be over-used by simultaneous checkouts.
- **Partial cancellations:** cancel and refund call the payment provider, then change status, then return stock, as separate steps (`routes/orders.ts:118-126`). A failure midway leaves a refunded order with stock not returned.
- **Low-stock check:** `reportLowStock` compares `quantity` to the reorder level, while the admin list uses `quantity - reserved`.

## Not covered

- The `shopfront-mailer` repository and whether emails are actually delivered.
- Tillpoint's real behaviour: webhooks, idempotency, and timeouts.
- The running system: actual load, error rates, and what the live AWS account contains beyond the Terraform.
- Whether the "daily log digest" that reorder warnings rely on exists.