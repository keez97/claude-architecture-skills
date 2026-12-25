# Architecture review: Shopfront (whole repository)

## Verdict

The overall shape is fine for a two-person shop at 300 orders a day, and most of it should stay as it is. The problem is checkout: it saves the order, takes stock and charges the card as separate unprotected steps. That lets you oversell, strand stock on every declined card, and charge a customer twice or without a paid order. Separately, the production database is reachable from the internet and its password is committed to git; that one is cheap to fix and should be done first.

## Basis

I read all the source (about 7,100 lines, 98 files) and 12 months of git history (151 commits). Nothing was run, so every finding comes from reading code and configuration.

Assumptions, since you were unavailable:

- **Drivers, in order:** no customer is charged wrongly; no stock is sold that isn't there; checkout stays up in December; two people can run it for under €100 a month. The last two are from `docs/architecture.md`; the first two are my guess.
- **Timing:** "next busy season" means December 2027, so there is time for structural work, not only patches.
- **Password:** the `db_password` in `infra/terraform/terraform.tfvars` is the live one.
- **Tillpoint:** it honours the idempotency keys you already send.
- **Scope:** nothing in the repo is off limits.

I wrote these to `docs/architecture/principles.md` (not committed) so you can correct them.

## Findings

### F1 · The production database is open to the internet and its password is in git — confidence: high
- **Evidence:**
  - `infra/terraform/main.tf:138-143` allows port 5432 from `0.0.0.0/0`.
  - `infra/terraform/main.tf:181` sets `publicly_accessible = true`.
  - `infra/terraform/terraform.tfvars:6` holds the master password and is tracked in git.
- **Why it matters:** anyone with read access to the repo, or a copy of it, can read and change orders, customer addresses and stock.
- **Structural cause:** `.github/workflows/deploy.yml:51-56` runs migrations from a GitHub runner, which needs the database to be public.
- **Recommendation:**
  1. Rotate the password now and supply it through `TF_VAR_db_password`. Deleting the line is not enough, because it stays in git history.
  2. Run `scripts/migrate.sh` as a one-off ECS task inside the VPC.
  3. Restrict 5432 to the services security group and turn off public access.
- **Cost / risk:** step 1 is a password change and a rollout. Steps 2 and 3 need a small migration image and a workflow change; a mistake blocks deploys but not the shop.
- **Not verified:** whether the committed password is still the live one.

### F2 · Checkout can oversell, and every declined card strands stock — confidence: high
- **Evidence:**
  - `services/orders/src/stock.ts:16-30` checks availability over HTTP.
  - `services/orders/src/stock.ts:33-46` then subtracts unconditionally, one statement per line, outside any transaction.
  - `db/migrations/002_inventory.sql:5` has no check that `quantity` stays at or above zero.
  - `services/orders/src/routes/checkout.ts:96-111` saves the order and takes stock before charging; nothing undoes either if the charge fails.
  - No code cleans up pending orders: the only references to `pending` are the insert, `markPaid` and the status table.
- **Why it matters:**
  - Two customers buying the last item both pass the check and both get an order.
  - A declined card leaves a pending order holding its stock until someone cancels it by hand in admin.
  - The customer's retry creates a second order and takes the stock again (`web/src/pages/CheckoutPage.tsx:144-157`).
  - In December, popular items will show sold out while sitting on the shelf.
- **Recommendation:**
  1. Move the stock subtraction into the `createOrder` transaction, as a conditional update that only succeeds when `quantity - reserved` covers the line. If any line fails, roll back and return the existing 409.
  2. When the charge is declined, cancel the order and return the stock in the same request.
  3. Add a sweep that cancels pending orders older than a few minutes, for crashes.
- **Cost / risk:** `stock.ts`, `db.ts`, `checkout.ts` and one migration adding the check constraint. The migration fails if any quantity is already negative, so look first.
- **Not verified:** whether production already has negative quantities or stale pending orders. Two queries will tell you.

### F3 · A customer can be charged with no paid order, and charged twice on retry — confidence: high for the mechanism, medium for how often
- **Evidence:**
  - `services/orders/src/routes/checkout.ts:106-112` charges and then marks the order paid in a separate write.
  - `services/orders/src/clients/payments.ts:30` uses `order-<id>` as the idempotency key, and every request creates a new order, so a retry gets a new key.
  - None of the four outbound calls in `services/orders/src/clients/` sets a timeout.
- **Why it matters:**
  - If the process dies or the database write fails after the charge, the customer has paid and the order stays pending with no payment reference.
  - If the browser gives up while the server is still working, the customer sees an error, tries again, and is charged for a second order.
- **Recommendation:**
  1. Have the checkout page generate one key per checkout attempt and send it with the request.
  2. Store the key on the order under a unique index, and return the existing order when it is seen again.
  3. Use that key as the Tillpoint idempotency key.
  4. Add timeouts to the four calls.
  5. When a charge outcome is unknown, leave the order pending for the F2 sweep to resolve against Tillpoint, and do not release its stock.
- **Cost / risk:** one migration, `checkout.ts`, `payments.ts` and `CheckoutPage.tsx`. It touches the payment path, so test it against the sandbox.
- **Not verified:** whether Tillpoint lets you look up a charge by your reference; that decides how the sweep resolves uncertain payments.

### F4 · Orders and inventory are separate services on paper only — confidence: high
- **Evidence:**
  - `docs/architecture.md:29-35` says each service is independently deployable, owns its data and talks only over HTTP.
  - `services/orders/src/stock.ts:35-58` writes `inventory_items` and `stock_movements` directly.
  - `.github/workflows/deploy.yml:62-73` always builds and rolls out all three services.
  - The two services changed together in 32 commits, 73% of the quieter one's.
- **Why it matters:** you pay for the split (a network hop inside checkout, stock rules written in two places) and get none of the independence.
- **Recommendation:** the principle should give way, not the code.
  - Merge inventory into the orders service as a module, with stock-taking as a function called inside the order transaction.
  - Keeping the split properly would mean a reserve-and-confirm protocol over HTTP, which is more moving parts than two people need.
  - Leave catalog separate: it is read-only for checkout and fails cleanly.
  - First step: after F2, move `takeStock` and `returnStock` next to the inventory code and update `docs/architecture.md`.
- **Cost / risk:** moves about 14 files, removes one ECS service and one load balancer rule, and changes the admin stock URLs or their routing.
- **What would change my answer:** a plan to give inventory its own database or its own team.

### F5 · Infrastructure can only be changed from one laptop, and there is no rollback handle — confidence: high
- **Evidence:**
  - `infra/terraform/main.tf:1-10` has no backend block, so state is a local file; the README says Niamh applies it from her machine.
  - `infra/terraform/main.tf:333` pins every task to `:latest`, and the deploy just forces a new deployment.
  - There are no down migrations.
- **Why it matters:**
  - If that laptop is lost or Niamh is away, nobody can safely change infrastructure. The state file also contains the database password.
  - Undoing a bad December deploy means reverting the commit and waiting for the full pipeline.
- **Recommendation:**
  1. Move state to an S3 backend with versioning. Locking needs a DynamoDB table on the pinned Terraform 1.7, or a newer Terraform.
  2. Have the workflow deploy the commit-SHA image it already pushes, so rolling back is redeploying the previous task definition.
- **Cost / risk:** a one-time state migration; the ECS service must ignore task-definition changes in Terraform.

### F6 · Nothing tells you checkout is failing — confidence: high
- **Evidence:**
  - `infra/terraform/main.tf` defines no alarms.
  - `services/orders/src/email.ts:38-48` logs and drops an email that cannot be queued.
  - The dead-letter queue at `main.tf:231` has nothing watching it.
- **Why it matters:** in December you would hear about payment errors from customers.
- **Recommendation:** add two alarms that email you both: 5xx on the orders target group, and messages in the dead-letter queue. No more than that.
- **Cost / risk:** a few Terraform resources.
- **Not verified:** the "daily log digest" mentioned in `stock.ts:70` lives outside the repo.

### F7 · Order types are kept in three hand-synced copies, and one has drifted — confidence: high
- **Evidence:**
  - The same types live in `packages/shared-types/src/index.ts`, `services/orders/src/types.ts` and `web/src/types/order.ts`; they changed together in 8 to 9 commits, every time.
  - Orders and web do not import the shared package.
  - The web `Order` type is already missing `discountCents` and `discountCode`.
- **Why it matters:** every order field change is three edits, and the compiler cannot catch a missed one.
- **Recommendation:** import the shared types in orders and web and delete the two copies. First step: the web app, where the drift is.
- **Cost / risk:** the orders Dockerfile must also copy `packages/`.

## Suggested order

1. **F1, step 1 (rotate the password):** do it this week; it is independent of everything else.
2. **F2:** the biggest December risk, and it puts stock handling where F4 wants it.
3. **F3:** builds on F2's pending-order sweep.
4. **F6:** small, and you want it before changing checkout further.
5. **F1, steps 2 and 3, and F5:** infrastructure work, best done together in a quiet month.
6. **F4:** the merge, once checkout is correct.
7. **F7:** any time.

## Deliberately not recommending

- **Multi-AZ, autoscaling, Redis, a message broker:** your documented trade-offs hold at this volume.
- **Merging catalog into the other services:** no correctness gain.
- **Private subnets with a NAT gateway:** the cost is out of proportion; the security groups do the job once F1 is fixed.
- **De-duplicating `http.ts`, `db.ts` and `logger.ts` across services:** small, stable files, and F4 removes one copy anyway.
- **Customer accounts or per-user admin logins:** three staff with a shared token is a reasonable choice.
- **A staging environment:** the sandbox key plus F5's rollback covers most of it.

## Worth preserving

- Checkout re-prices from the catalog database and never trusts the browser (`checkout.ts:57-75`, `routes/products.ts:45-53`).
- Inventory's own writes lock the row and log the movement in one transaction (`adjustments.ts`, `reservations.ts`). F2 should copy this pattern.
- Order status changes only succeed from the expected status (`db.ts:223-238`).
- Refund idempotency keys, the email dead-letter queue, and the seed script refusing non-local databases.

## Noticed in passing

- **SQL injection:** `services/orders/src/routes/orders.ts:44` puts the `status` query parameter straight into SQL; it is behind the admin token.
- **IAM:** one role is both execution and task role for all services, with `s3:*`, `sqs:*` and `secretsmanager:*` on everything (`main.tf:266-271`).
- **Stale basket prices:** the basket total comes from product prices saved in the browser, so after a price change a customer can be charged a different amount than the page showed.
- **Discount limits:** uses are counted after payment in a separate write, so `max_uses` can be exceeded.
- **React Query move:** it stopped at two pages; the rest use raw `fetch`.

## Not covered

- The running system: production data, AWS console settings, real traffic.
- The `shopfront-mailer` repository.
- Tillpoint's actual API behaviour.