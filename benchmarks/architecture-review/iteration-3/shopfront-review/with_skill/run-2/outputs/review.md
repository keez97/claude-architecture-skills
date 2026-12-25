# Architecture review: Shopfront (whole repository)

## Verdict

The overall shape is fine for a two-person shop at 300 orders a day, and you don't need more infrastructure. You will have problems in the busy season, though, because checkout takes stock and money in separate unprotected steps. A declined card removes stock for good, two shoppers can buy the last unit, and a customer can be charged for an order that stays unpaid. Fix that first; the rest is cheaper and less urgent. One thing to do this week regardless of season: the production database is open to the internet and its password is in git.

## Basis

- **Depth:** I read everything (98 source files, about 7,100 lines) plus the Terraform, the deploy workflow and a year of git history (151 commits). Nothing was run; this is from reading code.
- **Drivers I judged against, in order:**
  1. A customer is never charged without a correct order, or charged an amount other than the one shown (assumed).
  2. Stock figures are right (assumed).
  3. Checkout stays up in December (stated in `docs/architecture.md`).
  4. Either of you can run and recover the system (assumed).
  5. The bill stays under €100 a month (stated).
- **Assumptions, since you were unavailable:**
  - "Next busy season" means December 2027, so there is time for one medium-sized change, not only patches.
  - The three-service split is open to change.
  - The decisions listed in your architecture doc (single AZ, no autoscaling, in-memory cache, shared admin token, no staging) stand, and I did not challenge them.
  - The Terraform state exists only on Niamh's machine, because no backend is configured.
  - The repository is private.
- **Principles file:** I wrote these down in `docs/architecture-principles.md` (new, uncommitted). Correct anything that's wrong there.

## Findings

### F1 · Checkout can lose stock, oversell, and charge without a paid order — confidence: high

**Evidence**
- `services/orders/src/routes/checkout.ts:96-115` runs five separate steps with no transaction around them: create order, take stock, charge card, mark paid, count the discount use.
- If the card is declined (`services/orders/src/clients/payments.ts:39-42`), the request ends with the order still `pending` and the stock already taken. Nothing puts it back: there is no sweep job, and the only route is an admin cancelling by hand (`services/orders/src/routes/orders.ts:110-129`).
- `services/orders/src/stock.ts:16-45` checks availability over HTTP, then decrements unconditionally. Two checkouts for the last unit both pass, and `db/migrations/002_inventory.sql` has no constraint stopping the quantity going negative.
- If `markPaid` fails after the charge succeeds, the customer is charged and the order stays `pending`. There is no webhook or reconciliation in this repo.

**Why it matters**
Drivers 1 and 2. Declines are routine, so at peak every one of them quietly shrinks what you can sell, and a customer who retries takes stock a second time.

**Recommendation**
Keep the order of steps, but make them hold together:
1. Insert the order and decrement stock in one transaction, with the decrement guarded (`... WHERE quantity - reserved >= $n`); roll back and return 409 if any line falls short. This is the first step, and the HTTP availability check then becomes unnecessary.
2. If the charge is declined or fails, cancel the order and return the stock in one transaction.
3. Add a small job that cancels `pending` orders older than a few minutes, after asking Tillpoint by the `order-<id>` reference whether a charge exists.

**Cost / risk**
`checkout.ts`, `stock.ts`, `db.ts` and one migration (a `CHECK (quantity >= 0)`, which will fail if any row is already negative, so look first). It touches the busiest file in the repo (28 commits this year).

**Not verified**
Whether Tillpoint supports looking up a charge by reference or sending webhooks.

### F2 · The database is reachable from the internet, and infrastructure depends on one laptop — confidence: high

**Evidence**
- `infra/terraform/main.tf:138-143` opens port 5432 to `0.0.0.0/0`, and line 181 sets `publicly_accessible = true`.
- The master password is committed in `infra/terraform/terraform.tfvars`.
- The reason for the public database is structural: `.github/workflows/deploy.yml:51-56` runs migrations from a GitHub-hosted runner, which needs to reach it.
- `main.tf:1-10` has no backend, so the Terraform state is a local file, and the README says Niamh applies from her machine.
- All three services share one role with `s3:*`, `sqs:*` and `secretsmanager:*` on everything (`main.tf:266-271`).

**Why it matters**
Driver 4, and every other driver through it. Anyone with repo access, or a leak of it, has the customer and order data. If that laptop is lost, nobody can safely change the infrastructure.

**Recommendation**
1. Rotate the password now and take it out of the tfvars file; it stays in git history, so rotation is the real fix.
2. Move state to an S3 backend with locking.
3. Run migrations from inside the VPC (a one-off ECS task using the service image), then close the database security group to the services' group only.
4. Narrow the role to the images bucket, the email queue and the three secrets.

**Cost / risk**
Terraform plus one workflow step. Closing the database before migrations have moved inside the VPC will break deploys, so do it in that order.

### F3 · Three services cost you checkout reliability and buy nothing back — confidence: medium-high

**Evidence**
- The doc's principles 1 to 3 don't hold in practice. All three services use the same database and are rolled out together on every merge (`deploy.yml:62-74`), and orders writes inventory's tables directly (`services/orders/src/stock.ts:35-58`).
- Orders and inventory changed together in 32 commits this year, 73% of inventory's commits; 22% of all commits touch three or more modules.
- Checkout calls catalog and inventory through the public load balancer (`main.tf:344-345`) with no timeout on any call (`services/orders/src/clients/*.ts`).

**Why it matters**
Driver 3. Checkout works only when three single tasks and the load balancer are all up, and a slow dependency holds the request open rather than failing fast. Meanwhile the split's stated benefits, separate scaling and separate deploys, aren't being used.

**Recommendation**
Merge into one service with three modules: one Express app mounting the existing routers, one image, one ECS service. Keep the folders and the "only inventory code writes inventory tables" rule, enforced by function calls rather than HTTP. In this conflict the doc should give way, not the code. First step: after F1, have checkout call inventory's and catalog's functions in-process, which removes the two HTTP hops; then collapse the Dockerfiles and ECS services. Whether or not you merge, put a timeout on the Tillpoint call.

**What would change my answer**
A real need to scale catalog separately. But CloudFront caching of catalog reads would serve that better than a separate task.

**Cost / risk**
Mostly moving files and deleting two Dockerfiles, two target groups and the HTTP clients. The Terraform change replaces running services, so do it in a quiet month.

### F4 · A customer can be charged a different amount from the one on screen — confidence: high

**Evidence**
- `web/src/store/shopStore.ts:29-77` saves product prices to localStorage with no expiry.
- The basket and checkout totals are computed from that copy (`web/src/hooks/useCartTotals.ts`, `web/src/pages/CheckoutPage.tsx:99`); neither page refetches products.
- The server correctly re-prices (`checkout.ts:57-75`), but the request carries no expected total, so a difference is charged silently.

**Why it matters**
Driver 1. Change a price for a December sale and anyone with a basket from last week sees the old price and pays the new one, or the reverse.

**Recommendation**
Send `expectedTotalCents` with the checkout request and have the server answer 409 `price_changed` with fresh totals when it differs. That is the first step and closes the gap on its own. Then load basket products through React Query from the existing lookup endpoint and persist only the basket lines.

**Cost / risk**
One field in `validation.ts`, a check in `checkout.ts`, and handling in `CheckoutPage.tsx`.

### F5 · A rollback is a full eight-minute redeploy, and nothing tells you checkout is failing — confidence: medium

**Evidence**
- Task definitions point at `:latest` (`main.tf:333`), and the workflow rolls out with `--force-new-deployment` (`deploy.yml:72`). The SHA-tagged images are pushed but never referenced.
- Migrations run before the new code and only go forward (`scripts/migrate.sh`).
- There are no alarms anywhere in `infra/terraform`. Low stock and failed emails are log lines only (`stock.ts:72-86`, `email.ts:39-49`).

**Why it matters**
Drivers 3 and 4. With no staging, production is where you find a bad merge, and in December the way back is a revert commit through the whole pipeline. You would find out from a customer.

**Recommendation**
1. Deploy by image SHA, so that rolling back means re-running the deploy with the previous SHA.
2. Add three alarms that email you both: 5xx responses on the orders target group, unhealthy targets, and messages in the email dead-letter queue.
3. Write down the rule that a migration must work with the code that is already running.

**Cost / risk**
A workflow change, plus `ignore_changes` on the task definition in Terraform, plus a few alarm resources.

**Not verified**
Whether alarms or a log digest exist outside this repo.

### F6 · Order types are kept in three hand-copied files that have already drifted — confidence: high

**Evidence**
- `packages/shared-types/src/index.ts`, `services/orders/src/types.ts` and `web/src/types/order.ts` changed together in 8 to 9 commits, every time one of them changed.
- Neither orders nor web depends on the shared package.
- The web copy of `Order` already lacks `discountCents` and `discountCode`.

**Why it matters**
Driver 4. Every order field is three edits, and a missed one isn't caught by the type-checker.

**Recommendation**
Make orders and web import these types from `@shopfront/shared-types` and delete the copies. Start with web, which needs no Docker change.

**Cost / risk**
Small. The orders Dockerfile needs to copy `packages/`, as catalog's already does.

## Suggested order

1. **This week:** rotate the database password and move the Terraform state off the laptop (the first half of F2). It is cheap, and the exposure exists today.
2. **F1**, the checkout write path. It is the main December risk and everything else builds on it.
3. **F4**, the expected total. It is small and touches the same files while you're there.
4. **F5**, SHA deploys and three alarms, so later changes are safe to ship and to undo.
5. **The rest of F2:** migrations inside the VPC, then close the database.
6. **F3**, the merge, in a quiet month (spring). F1 already removes most of the pain, and the merge removes the remaining failure points.
7. **F6**, any time; it gets easier after F3.

## Deliberately not recommending

- **Multi-AZ, autoscaling or a bigger database.** You accepted that trade-off in writing, and 300 orders a day doesn't strain a single task.
- **A queue or broker between orders and inventory.** You were right to reject it; one database transaction does the job better.
- **Redis for the catalog cache.** The in-process cache with clear-on-edit is correct at this size.
- **Customer accounts or per-user admin logins.** With three staff and a documented decision, it isn't worth the cost yet.
- **A staging environment.** SHA rollbacks and alarms give most of the safety for much less upkeep.
- **Splitting `web/src/lib/countries.ts` or `main.tf`.** They are large but stable.

## Worth preserving

- Server-side re-pricing from the database, bypassing the cache (`services/catalog/src/routes/products.ts`, the lookup route).
- Inventory's own writes: row locks, with the stock level and its movement record written in one transaction (`services/inventory/src/adjustments.ts`, `reservations.ts`). F1 should copy this pattern.
- Order status changes that check the current status first (`moveOrder` in `services/orders/src/db.ts`).
- Idempotency keys on Tillpoint calls, and the email queue with a dead-letter queue.
- One error shape, zod validation at the edge, and structured logs across all three services.

## Noticed in passing

- **SQL injection** in the admin orders list: `status` is concatenated into the query (`services/orders/src/routes/orders.ts:43-45`). It is behind the admin token, but fix it.
- **No `package-lock.json`.** CI and the Docker builds run `npm install` against `^` ranges, so a December deploy can pull in dependency versions you never tested.
- **Cancel and refund** call Tillpoint before changing the order status (`orders.ts:122-125`, `144-145`). If the status change loses a race, the money is refunded and the order still shows as paid.
- **Discount `max_uses`** is checked at the start and counted at the end (`db.ts:250-268`), so concurrent checkouts can exceed it.

## Not covered

- The running system: real latency, load, and the actual AWS configuration compared with the Terraform.
- The `shopfront-mailer` repository, and Tillpoint's behaviour on duplicates, lookups and webhooks.
- Anything that exists only outside the repo, such as the daily log digest, any console-made alarms, and backup restore tests.