# Architecture review: Shopfront (whole repo)

## Verdict

Capacity is not your problem: 300 orders a day is a tiny load for this setup, and the cost and sizing choices are sound. Your problems will come from checkout, which loses stock and can double-charge when a card is declined or a call fails, and those cases scale with December volume. The production database is also open to the internet with its password committed to git; fix that this week. The three-service split costs you more than it gives two people, and I would merge it into one service, but only after the checkout fixes.

## Basis

I read all of it (about 7,100 lines) plus a year of git history (151 commits). Nothing was run, and nobody was available to confirm anything, so the review rests on these assumptions:

- **Timing:** "next busy season" means December 2027, so you have months, not days.
- **Drivers, in order:**
  1. A paying customer gets an order, is charged once, and is charged what they were shown (assumed).
  2. Stock figures can be trusted (assumed).
  3. Checkout stays up in December (stated in `docs/architecture.md`).
  4. Two people can run it for under €100 a month (stated in `docs/architecture.md`).
- **Payments:** Tillpoint sends no webhooks that something outside this repo reconciles.
- **Password:** the `db_password` in `infra/terraform/terraform.tfvars` is the live one.
- **Stock:** counts per product are low enough that customers compete for the last units.
- **Services:** there is no plan to scale or release the services separately, or to hand one to another team.

I wrote these to `docs/architecture/principles.md` (uncommitted), labelled as unconfirmed; correct anything that is wrong there.

## Findings

### F1 · A declined or failed payment loses stock, and a retry can charge twice (confidence: high)

**Evidence**
- `services/orders/src/routes/checkout.ts:96-112` saves a pending order, takes stock, then charges the card, as three separate steps with no transaction and nothing to undo them.
- If the card is declined, the order stays `pending` and the stock stays taken. Nothing sweeps old pending orders; the only background job is reservation expiry in `services/inventory/src/jobs.ts`.
- `services/orders/src/stock.ts:33-44` decrements stock unconditionally, long after the availability check at `stock.ts:16`. `db/migrations/002_inventory.sql` has no check on `quantity`, so two buyers of the last unit both succeed and stock goes negative.
- `services/inventory/src/levels.ts:19` clamps available stock to zero, which hides the negative figure.
- The idempotency key is `order-<id>` (`checkout.ts:109`). If the charge succeeds but the response is lost or `markPaid` fails, the customer's retry creates a new order with a new key and is charged again.

**Why it matters**
Drivers 1 and 2. Every declined card in December removes real stock from sale until staff notice and cancel the order by hand.

**Recommendation**
1. First step: put the order insert and a guarded decrement in one transaction (`... WHERE quantity - reserved >= $1`, roll back if no row is updated).
2. Catch a failed charge, cancel the order and return the stock.
3. Have the browser send a per-attempt key and use it as the idempotency key, so a retry finds the existing order.
4. Add a sweep that cancels pending orders older than a few minutes, after asking Tillpoint whether the charge exists.

**Cost / risk**
`checkout.ts`, `stock.ts`, `db.ts`, one migration and a small web change. It is the busiest file in the repo (28 commits) and has no tests on this path, so write those first.

**Not verified**
How Tillpoint treats a repeated idempotency key, and whether it offers a charge lookup.

### F2 · The production database is reachable from the internet and its password is in git (confidence: high)

**Evidence**
- `infra/terraform/main.tf:138-143` opens port 5432 to `0.0.0.0/0`, and `main.tf:181` sets `publicly_accessible = true`.
- `infra/terraform/terraform.tfvars` is tracked in git and contains `db_password`.
- The exposure exists because `.github/workflows/deploy.yml` runs migrations from a GitHub-hosted runner.
- There is no `backend` block in `main.tf`, so the Terraform state, which also holds the password, lives only on Niamh's machine.

**Why it matters**
Anyone who sees the repo can read or alter every customer's name, address and order. If that laptop is lost, nobody can safely change the infrastructure (driver 4).

**Recommendation**
1. Now: rotate the password and pass it via `TF_VAR_db_password` or RDS-managed credentials. The old one stays in git history, so rotation is what counts.
2. Move state to an S3 backend with locking.
3. Run migrations as a one-off ECS task inside the VPC.
4. Then restrict the database security group to the services' group and turn off public access.

**Cost / risk**
Terraform and the deploy workflow only. Closing the port before step 3 breaks deploys, so keep the order.

**Not verified**
Whether the committed password is live; the AWS account itself.

### F3 · A slow dependency hangs checkout, and nothing tells you (confidence: medium)

**Evidence**
- None of the outbound calls sets a timeout: `services/orders/src/clients/catalog.ts:15`, `clients/inventory.ts:13`, `clients/payments.ts:28`.
- Calls between services go out through the public load balancer (`main.tf:344-345`).
- `main.tf` defines no alarms at all, including on the email dead-letter queue.
- A failed email enqueue is only a warning log (`services/orders/src/email.ts:38-48`).

**Why it matters**
Driver 3. If Tillpoint is slow, the browser gets a gateway error while the server carries on and may still charge the card, which leads straight into the F1 retry. You would learn about it from customer emails.

**Recommendation**
1. Add `AbortSignal.timeout` to the three clients, with a short one for catalog and inventory and a longer one for payments.
2. Add three alarms that email you both: 5xx responses on the orders target group, dead-letter queue depth above zero, and pending orders older than ten minutes.

**Cost / risk**
Three small files and about thirty lines of Terraform. Low risk.

**Not verified**
Actual timeout defaults in the running stack. As I recall, Node's fetch waits minutes and CloudFront's origin timeout is 30 seconds; I did not check either.

### F4 · A bad deploy can't be rolled back quickly (confidence: high)

**Evidence**
- The task definitions pin `:latest` (`main.tf:333`), and the deploy forces a new deployment of all three services (`deploy.yml`, "Roll out services").
- Migrations run before the images are built and are forward-only.
- Images are pushed as `latest` before the rollout, so a task that restarts on its own picks up code that hasn't been rolled out, or half of a failed build.

**Why it matters**
Driver 4, and there is no staging environment. A broken checkout in December is fixed by a revert commit and another full pipeline run (the README puts a deploy at about eight minutes), and a migration can't be reverted.

**Recommendation**
1. Deploy by commit SHA: register a task definition revision per deploy and have Terraform ignore `task_definition`.
2. Turn on the ECS deployment circuit breaker with rollback.
3. Adopt the rule that a migration must work with the previous version of the code.
4. Rollback then becomes "point the service at the previous revision".

**Cost / risk**
The deploy workflow and a few lines of Terraform.

### F5 · Three services give you the costs of a split without its benefits (confidence: high on evidence, medium on recommendation)

**Evidence**
- All three share one database and one database user, and every deploy releases all three.
- All three have the same size, secrets and IAM role (`main.tf:319-368`).
- Orders has written inventory's tables directly since 2025-10-31 (`services/orders/src/stock.ts`), bypassing the row locks and checks in `services/inventory/src/adjustments.ts`. That is how F1's oversell got in.
- Inventory and orders changed together in 32 commits (73% of the quieter one's), and 22% of all commits touch three or more modules.
- `http.ts` is byte-identical in all three services.
- The order types exist in three copies. `web/src/types/order.ts` has already drifted: it lacks `discountCents` and `discountCode`.

**Why it matters**
Driver 4. `docs/architecture.md` principles 1 to 3 describe a system the code doesn't implement, and the gap is where the stock problems come from.

**Recommendation**
Let the principle give way, not the code: make it one service with `catalog/`, `orders/` and `inventory/` as modules.
1. First step: add one entry point that mounts the existing routers (their path prefixes are already distinct) and deploy it alongside the current services.
2. Replace the two HTTP clients with function calls.
3. Move stock-taking into the inventory module, on the order's transaction.
4. Delete two ECS services.
5. Independently and cheaply: make orders and web import `@shopfront/shared-types` and delete their copies.

I would change this answer if you showed me that catalog needs different scaling; nothing in the repo does.

**Cost / risk**
Mostly moving files, plus Terraform and the workflow. Do it after F1 and F4 so you can roll back.

### F6 · The customer can be charged a different total from the one on screen (confidence: high on mechanism)

**Evidence**
- The basket takes prices from products saved in `localStorage` (`web/src/store/shopStore.ts:29-76`, `web/src/lib/cart.ts:17`), and nothing refreshes them.
- The server correctly re-prices, but `checkout.ts` never compares its total with what the page showed.

**Why it matters**
Driver 1. A price change, or a discount code that expired since the customer pressed "Apply", is charged silently.

**Recommendation**
Send `expectedTotalCents` with checkout and return 409 with the new totals on a mismatch.

**Cost / risk**
Two files.

## Suggested order

1. **F2, step 1 (rotate the password)**: today. The rest of F2 can follow within weeks.
2. **F1**: the real December risk, and the one that needs a quiet period and tests.
3. **F3 and F6**: small, and they make the F1 failure cases rarer and visible.
4. **F4**: before any large change, so that the next step is reversible.
5. **F5**: last, in the spring. It makes the F1 fix clean and removes most of F3's surface.

## Deliberately not recommending

- **Multi-AZ, autoscaling, bigger instances:** your documented trade-off holds at this volume.
- **A message broker or Redis:** your reasons in `docs/architecture.md` are right.
- **Customer accounts or per-user admin logins:** fine for three staff. Do rotate the shared token when someone leaves.
- **A staging environment:** F4 buys more for less.
- **Unifying the web app's three data-fetching styles** (React Query on 2 pages, `useApi` on admin, raw `fetch` elsewhere): it is inconsistent with the docs but not hurting you.

## Worth preserving

- Server-side re-pricing, and the name and price snapshot on `order_items`.
- Inventory's locked, transactional adjustments and reservations, with a movement log. This is the pattern checkout should use.
- `moveOrder`'s compare-and-set on order status.
- Card tokenisation hosted by Tillpoint.
- Plain SQL migrations and zod validation at the edges.
- The email queue with a dead-letter queue.

## Noticed in passing

- **SQL injection:** `services/orders/src/routes/orders.ts:44` builds SQL from the `status` query string. It is behind the shared admin token, but fix it.
- **Over-broad IAM:** one role with `s3:*`, `sqs:*` and `secretsmanager:*` on `*` serves as both execution and task role for every service (`main.tf:266-271`).
- **Discount limits:** `recordDiscountUse` runs after payment and isn't atomic with the check, so `max_uses` can be exceeded.

## Not covered

The running AWS account, the `shopfront-mailer` repository, Tillpoint's real behaviour, and actual traffic or latency. Claude memory could not be read in this session, so no earlier preferences were applied.