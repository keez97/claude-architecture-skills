# Architecture review: Shopfront (whole repository)

## Verdict

The structure will not fall over under December load, but it will lose stock and money accuracy, and it has one exposure to close this week. Checkout takes stock and charges the card as separate, unprotected steps, so every declined card strands stock and two shoppers can buy the last unit. The production database is open to the internet with its password committed in git. The three-service split is the root of the checkout problem: it costs you a network boundary without giving you separate deploys, separate data or separate scaling.

## Basis

I read all of the source (98 files, about 7,100 lines) and the last 12 months of git history (151 commits). Nothing was run against AWS or Tillpoint.

Nobody was available to answer questions, so I assumed the following:

1. **Drivers, in order:** money and stock stay right; checkout survives December and a bad release can be undone quickly; two people can run all of it for under €100 a month; customer data is not exposed. The third is stated in `docs/architecture.md`; the rest are inferred.
2. **"Next busy season" means December 2027**, so there is time for a structural change after the urgent fixes.
3. **A declined card should release its stock at once.**
4. **The password in `infra/terraform/terraform.tfvars` is the live one.**
5. **Nothing outside this repo reconciles payments**: no Tillpoint webhooks, and the mailer only sends email.
6. **The decisions in `docs/architecture.md` are still wanted**: single task, single zone, no broker, guest checkout, shared admin token, no staging.

I wrote these to `docs/architecture-principles.md` (uncommitted) so you can correct them.

## Findings

### F1 · A declined card keeps the stock, and two shoppers can buy the last unit — confidence: high

**Evidence**
- `services/orders/src/routes/checkout.ts:96-112` creates the order, takes stock, then charges. If the charge throws, including an ordinary decline, nothing puts the stock back and the order stays `pending`.
- Nothing sweeps pending orders. The only background job is reservation expiry (`services/inventory/src/jobs.ts`); the only way back is a manual cancel in the admin.
- `services/orders/src/stock.ts:33-44` decrements unconditionally, one statement per line with no transaction. The availability check at `checkout.ts:83` is a separate, earlier HTTP read.
- `db/migrations/002_inventory.sql:5` has no floor on `quantity`, so it can go negative.
- If `markPaid` (`checkout.ts:112`) fails after a successful charge, the customer is charged and the order stays `pending`.

**Why it matters**
Driver 1. In December each declined card removes units from sale until someone notices. A customer who retries creates a second order that takes the stock again. Two checkouts for the last unit both pass the check and both are charged.

**Recommendation**
1. Move the decrement into the `createOrder` transaction as a guarded update (`... WHERE quantity - reserved >= $n`) and roll back if any line updates no row. This works today because the services already share a database.
2. Wrap the charge so any failure cancels the order and returns the stock.
3. Add a small sweep that cancels `pending` orders older than a few minutes; this also covers a crash mid-checkout.

**Cost / risk**
Three files in `services/orders`, no migration. It touches checkout, so test declines against the Tillpoint sandbox. It deepens orders writing inventory tables, which F3 resolves.

**Not verified**
How Tillpoint treats a retry with the same idempotency key, and how often cards are declined in production.

### F2 · The production database is open to the internet and its password is in git — confidence: high

**Evidence**
- `infra/terraform/main.tf:138-143` allows port 5432 from `0.0.0.0/0`.
- `main.tf:181` sets `publicly_accessible = true`, on public subnets (`main.tf:159`).
- `infra/terraform/terraform.tfvars:6` holds `db_password` in a tracked file, present since the first Terraform commit.
- The structural reason is `.github/workflows/deploy.yml:51-56`: migrations run from a GitHub-hosted runner, which has to reach the database from outside.

**Why it matters**
Driver 4. Anyone who has ever had read access to the repository can read and change every order, address and stock level.

**Recommendation**
1. Rotate the password now and supply it from outside the repo (`TF_VAR_db_password` or Secrets Manager). Git history keeps the old one, so rotation is the fix, not deletion.
2. Run migrations inside the VPC, as a one-off ECS task the workflow starts and waits for.
3. Then restrict the security group to the services' group and set `publicly_accessible = false`.

**Cost / risk**
Step 1 is one Terraform apply and a restart of the three services. Steps 2 and 3 need one new task definition and a workflow change. Closing the group before moving migrations breaks deploys.

**Not verified**
Whether the committed password is still the live one, and whether anything else connects from outside.

### F3 · Three services cost a network boundary and give none of the independence they were built for — confidence: high on the evidence, medium on the remedy

**Evidence**
- **Deploys:** `deploy.yml:62-73` builds and restarts all three services on every merge, so none is ever released alone.
- **Data:** `services/orders/src/stock.ts:35-43`, `51-58` and `73-77` read and write `inventory_items` and `stock_movements` directly. This contradicts principles 2 and 3 in `docs/architecture.md`.
- **Change history:** orders and inventory changed together in 32 commits, 73% of the quieter one's changes. `inventory/src/levels.ts` and `orders/src/stock.ts` moved together 10 times.
- **Scaling:** `main.tf:376` runs one task each with no autoscaling, so separate scaling is unused.
- **Runtime:** one checkout needs all three tasks up and makes two calls out through the public load balancer (`main.tf:344-345`), with no timeout set on them.
- **Duplication:** `db.ts`, `http.ts` and `logger.ts` exist three times.

**Why it matters**
Drivers 1 and 3. F1 exists because stock and orders sit on opposite sides of a boundary that cannot share a transaction, and the code already routes around it. Two people are keeping two services in step by hand.

**Recommendation**
Let the principles give way, not the code: make it one deployable with three modules.
1. Build one image whose `index.ts` mounts the three existing routers, and run that image in all three ECS services. No infrastructure change, and the URLs stay the same.
2. Replace `clients/catalog.ts` and `clients/inventory.ts` with direct calls. Move `takeStock` and `returnStock` into the inventory module, taking the caller's transaction, so one module writes those tables again.
3. Collapse Terraform to one service and target group.
4. Update `docs/architecture.md`.

I would change this answer if a second team took over part of the system, or if catalog traffic needed more tasks than checkout.

**Cost / risk**
Mostly mechanical: one entry point, one Dockerfile, the `services` map in `main.tf`, and two client files deleted. Step 3 changes production routing, so do it in a quiet month. The catalog cache and expiry job assume a single task, which stays true.

**Not verified**
Production traffic per service.

### F4 · Undoing a bad release takes a full pipeline run, and nothing tells you checkout is failing — confidence: high

**Evidence**
- **Image tags:** `main.tf:333` pins every task to `:latest`, and `deploy.yml:72` only forces a redeploy. The SHA-tagged image is pushed but never referenced, so there is no previous version to point back to.
- **Rollback path:** a revert commit through the same workflow, which the README puts at about eight minutes. Migrations run first and have no down path.
- **Dependencies:** there is no `package-lock.json`, and CI and the Dockerfiles run `npm install`, so a rebuild of the same commit can pull different versions.
- **Alerting:** Terraform defines log groups but no alarms. Payment errors and the email dead-letter queue are visible only to someone reading logs.
- **Terraform state:** there is no `backend` block (`main.tf:1-10`), so state lives on Niamh's machine.

**Why it matters**
Drivers 2 and 3. With no staging, production is the test. A checkout bug that passes `/health` is found by customers, and the fix is at least one full pipeline away. If the laptop is lost, nobody can safely change the infrastructure.

**Recommendation**
1. Commit a lockfile and switch to `npm ci`.
2. Deploy by registering a task definition with the `$GITHUB_SHA` image, so rollback is one `update-service` to the previous revision. Add `ignore_changes` for the task definition in Terraform.
3. Move state to an S3 backend with locking.
4. Add two alarms: 5xx on the orders target group, and any message in the email dead-letter queue.

**Cost / risk**
Workflow and Terraform only. The state migration is a one-time `terraform init -migrate-state`; back up the state file first.

**Not verified**
Whether alarms or dashboards exist outside Terraform, and which locking mechanism the pinned Terraform 1.7 supports.

### F5 · The total shown at checkout can differ from the amount charged — confidence: medium

**Evidence**
- `web/src/store/shopStore.ts:29-76` persists every product seen, with its price, to localStorage and never expires it.
- `web/src/hooks/useCartTotals.ts` and `web/src/pages/CheckoutPage.tsx:99` compute "Total to pay" from that copy. Neither the basket nor the checkout page refetches products.
- The server re-prices correctly, but the request carries no expected total (`services/orders/src/validation.ts`, `checkoutSchema`), so it charges the new amount without comparing.

**Why it matters**
Driver 1. A returning customer with a basket from last week sees the old price and is charged the new one. Seasonal price changes make December the likely time.

**Recommendation**
1. Send `expectedTotalCents` with checkout and answer 409 `price_changed` when it differs, as `out_of_stock` already does.
2. Refresh basket products through the existing lookup endpoint when the basket or checkout page opens.

**Cost / risk**
One schema field, one check and one fetch. Deploy the server before the web app so old clients keep working.

**Not verified**
How often prices change while baskets are open.

### F6 · The order contract is hand-copied in three files and one copy has drifted — confidence: high

**Evidence**
- `Order` is defined in `packages/shared-types/src/index.ts`, `services/orders/src/types.ts` and `web/src/types/order.ts`.
- The three changed together in 8 to 9 commits, every time one of them changed.
- Neither orders nor web imports the shared package.
- The web copy lacks `discountCents` and `discountCode` (`web/src/types/order.ts:24-40`), and `web/src/pages/OrderDetailPage.tsx` never mentions a discount.

**Why it matters**
Driver 3. Every order field is three edits, and the copy that was missed already means a discounted order's page cannot show why the total is lower.

**Recommendation**
Make orders and web import from `@shopfront/shared-types` and delete the copies. Start with web, which has no Docker build. Orders also needs `COPY packages` in its Dockerfile.

**Cost / risk**
Type-only change; the compiler finds every mismatch.

## Suggested order

1. **F2 step 1, this week:** rotate the password and take it out of the repo. It is independent of everything else.
2. **F1:** small, and it fixes the money and stock problem regardless of what you decide on F3.
3. **F4 steps 1 and 2:** lockfile and SHA-pinned deploys, so later changes can be undone quickly.
4. **F2 steps 2 and 3, then the rest of F4:** move migrations inside the VPC, close the database, add state backend and alarms.
5. **F5 and F6:** small, any time.
6. **F3:** in a quiet month, well before autumn. It makes the F1 fix clean and removes two tasks and a hop.

## Deliberately not recommending

- **A second task, multi-AZ or autoscaling:** 300 orders a day does not need it, and your document accepts the downtime trade.
- **Redis for the catalog cache:** one task, cleared on every admin edit.
- **A queue between orders and inventory:** your decision against it is right, and F3 removes the hop altogether.
- **Customer accounts or per-user admin logins:** accepted for three staff.
- **A staging environment:** quick rollback (F4) buys more for less.
- **Unifying the web app's data fetching:** React Query in 2 pages, raw `fetch` in 6 and `useApi` in 3 is inconsistent, but I traced no failure to it. Use React Query for new pages.

## Worth preserving

- **Server-side re-pricing:** `checkout.ts:57-75`, with the catalog lookup bypassing the cache.
- **Guarded order status moves:** `moveOrder` (`services/orders/src/db.ts:223-238`) changes status only from the expected one, so a double-clicked cancel cannot refund or restock twice.
- **Inventory's own writes:** adjustments and reservations lock the row and write the movement in the same transaction. This is the pattern F1 should copy.
- **Payment idempotency keys:** set on both charges and refunds.
- **Plain SQL migrations**, and a seed script that refuses non-local databases.

## Noticed in passing

- **SQL injection:** `services/orders/src/routes/orders.ts:44` builds SQL from the `status` query parameter. It is behind the admin token but should be parameterised.
- **Over-broad IAM:** `main.tf:266-271` gives all three services one role with `s3:*`, `sqs:*` and `secretsmanager:*` on every resource.
- **Discount limits:** `max_uses` is checked before payment and incremented after, unguarded (`db.ts:250-268`), so a limited code can be over-used.
- **Migration bookkeeping:** `scripts/migrate.sh:23-24` applies and records a migration in separate commands; a failure between them makes the next deploy re-apply it.
- **Lost emails:** `services/orders/src/email.ts:38-48` only logs a warning if queueing fails, so the confirmation is lost.

## Not covered

- The running system: real traffic, decline rates, AWS console settings and the actual bill.
- The `shopfront-mailer` repository.
- Tillpoint's behaviour beyond what the client code shows.
- I could not read Claude's memory directory for earlier notes on this project, so none were used.