# Architecture review: Shopfront (whole repo)

## Verdict

Capacity is not your problem: 300 orders a day is small for this setup. Your problems are in what happens when a step fails. Checkout loses stock on every declined card, and the production database is open to the internet with its password in git. A bad deploy also has no quick way back. Fix those three before the peak and leave the larger restructuring until January.

## Basis

- **Depth:** single pass over the whole repo, with every cited location reopened afterwards.
- **History:** 151 commits from the last 12 months analysed.
- **Drivers, in order:** no charge without a recorded order, correct stock, operable by two people, small bill. They are inferred from `docs/architecture.md` and the README.
- **Principles file:** I wrote the drivers and your stated principles to `docs/principles.md`, uncommitted. Edit or delete it as you like.

Assumptions, since you were unavailable:

1. Overselling a last unit, or showing stock as gone when it isn't, costs you more than a few minutes of downtime.
2. The `db_password` in `terraform.tfvars` is the live one.
3. Tillpoint honours the idempotency key you send, and payment tokens are single-use. I can't see their API.
4. Nothing exists outside this repo except the mailer, so there are no hand-made alarms or other infrastructure.
5. Time before the peak is short, so I ordered by smallest safe change first. The session clock and your latest commits say late December; if you are already in the peak, do steps 1 to 3 only.
6. The one-zone, one-task trade-off in `docs/architecture.md` still stands.

## Findings

### F1 · Every declined card permanently removes stock, and two buyers can both get the last unit (confidence: high)

- **Evidence:**
  - `services/orders/src/routes/checkout.ts:96-112` saves the order, takes stock, then charges the card.
  - If the charge throws (`clients/payments.ts:39-46`), nothing returns the stock or closes the order.
  - `stock.ts:33-44` runs one unguarded `UPDATE` per line outside any transaction, and `inventory_items.quantity` has no check constraint.
  - The availability check at `checkout.ts:83` is a separate HTTP read made before the write.
  - Nothing sweeps `pending` orders; the only way back is an admin cancelling each one by hand.
- **Why it matters:**
  - Drivers 1 and 2. A customer who mistypes a card and retries takes the stock twice.
  - Over a busy fortnight, products drift to "out of stock" while they are still on the shelf.
  - If the charge succeeds but `markPaid` fails, the customer is charged, sees an error, and the order stays `pending` with no email.
- **Recommendation:**
  - First step: put the order insert and the stock decrement in one transaction, with `WHERE quantity - reserved >= $1`, and roll back with the existing 409 if no row updates.
  - Then, on a 402 decline, cancel the order and return the stock in one transaction.
  - On an unknown outcome, leave the order `pending` and log it at error level.
- **Cost / risk:** `checkout.ts`, `stock.ts` and `db.ts` in orders, plus one migration for a `CHECK (quantity >= 0)`. It touches the hottest file in the repo (28 commits), so test with the sandbox decline card.
- **Not verified:** whether Tillpoint can look up a charge by reference, which would let you automate the `pending` clean-up.

### F2 · The production database accepts connections from anywhere, and its password is in git (confidence: high)

- **Evidence:**
  - `infra/terraform/main.tf:138-143` opens port 5432 to `0.0.0.0/0`.
  - `main.tf:181` sets `publicly_accessible = true`.
  - `terraform.tfvars:6` holds the password; the file is tracked and `.gitignore` doesn't cover it.
  - The likely reason is that `deploy.yml:51-56` runs migrations from a GitHub runner.
- **Why it matters:** anyone with repo access, or a leaked clone, has every customer's name, address and order.
- **Recommendation:**
  - First step, today: rotate the password and supply it from outside git. The old one stays in history, so rotation is the fix.
  - Then run migrations as a one-off ECS task inside the VPC.
  - Then limit the database security group to the services' group and turn off public access.
- **Cost / risk:** rotation means updating the Secrets Manager value and the GitHub secret, then restarting the tasks. The migration move changes one step in `deploy.yml`.

### F3 · A bad deploy in December has no quick way back (confidence: high)

- **Evidence:**
  - Every merge to `main` applies migrations to production, then rolls out all three services (`deploy.yml:51-74`).
  - Task definitions pin `:latest` (`main.tf:333`).
  - SHA-tagged images are pushed (`deploy.yml:64-65`), but nothing deploys them.
  - There are no down migrations and no staging environment.
- **Why it matters:**
  - Driver 3. Rolling back means a revert commit and another full pipeline run, with checkout broken meanwhile.
  - It also contradicts principle 1 in your own doc: no service can be released or rolled back alone.
- **Recommendation:**
  - First step: have the workflow register a task definition with the `$GITHUB_SHA` image and deploy that. Rollback then means pointing the service at the previous revision.
  - Add `ignore_changes = [task_definition]` on the ECS service so Terraform doesn't undo it.
  - Agree on additive-only migrations until January.
- **Cost / risk:** `deploy.yml` and one block in `main.tf`. Try it on a quiet morning.

### F4 · Checkout hangs for as long as any dependency hangs, and nothing tells you (confidence: high on the code, medium on the consequence)

- **Evidence:**
  - None of the four `fetch` calls in `services/orders/src/clients/` sets a timeout, and there is no shared wrapper.
  - Checkout needs catalog, inventory and Tillpoint to all answer.
  - `main.tf` defines no alarms; a failed payment call only writes a log line.
- **Why it matters:**
  - Driver 1. A slow Tillpoint call can outlive the customer's request and still charge the card, which feeds the paid-but-pending case in F1.
  - You would find out from a customer email.
- **Recommendation:**
  - First step: add `signal: AbortSignal.timeout(...)` at the four call sites.
  - Then add one CloudWatch alarm on 5xx responses from the orders target group, sent to both your phones.
- **Cost / risk:** three files and one Terraform resource. Set the payment timeout generously.
- **Not verified:** how Tillpoint behaves when a request is aborted mid-charge.

### F5 · Infrastructure can only be changed from one laptop (confidence: high)

- **Evidence:** `main.tf:1-10` has no backend block, so state is local. The README says Niamh applies from her machine.
- **Why it matters:** Driver 3. If that laptop is lost or Niamh is away during the peak, nobody can safely resize a task or the database.
- **Recommendation:** add an S3 backend with a DynamoDB lock table and migrate the state with `terraform init -migrate-state`. Terraform is pinned to 1.7, which predates S3-native locking.
- **Cost / risk:** one bucket, one table and a few lines of configuration. The state contains the database URL, so keep the bucket private and encrypted.

### F6 · The three-service split costs you on most changes and buys nothing as deployed (confidence: medium; after December)

- **Evidence:**
  - 73% of inventory commits also touch orders (32 commits). `inventory/levels.ts` and `orders/stock.ts` changed together 10 times.
  - Orders writes `inventory_items` and `stock_movements` directly, against principles 2 and 3.
  - All three services share one database and one pipeline, with one task each.
  - `http.ts` is byte-identical in all three services.
  - Order types exist in three copies that always change together (8 to 9 commits). Neither orders nor web imports `shared-types`.
- **Why it matters:** the split was meant to protect checkout, but checkout now fails if any of the three is down. The stock rule lives in two services.
- **Recommendation:**
  - First step: move the take-stock and return-stock SQL into inventory's code as functions that accept a transaction, and import them from orders.
  - Then decide whether to run one deployable with three modules.
  - Separately, point orders and web at `shared-types` and delete the copies.
- **Cost / risk:** the first step is small once F1 is done. The full merge touches the Dockerfiles, Terraform and the load balancer rules, so don't start it before January.

## Suggested order

1. **F2, rotation only.** It takes minutes and is the only finding where harm may already be happening.
2. **F1.** It is the one that loses sales and creates refund emails during the peak.
3. **F3.** Do it before F1 ships if you can, so the F1 change has a way back.
4. **F4.** The timeouts and the alarm are small and can go out together.
5. **F5, then the rest of F2.** Closing the database to the internet depends on moving migrations into the VPC.
6. **F6 in January.** The F1 work makes its first step nearly free.

## Deliberately not recommending

- **Autoscaling, more tasks, a bigger database:** nothing in the code suggests 300 orders a day strains it.
- **Multi-AZ:** your doc accepts the outage risk for the cost, and that still looks right.
- **Redis:** the in-process cache is correct with one catalog task, and checkout bypasses it for prices.
- **A queue between orders and inventory:** one transaction solves F1 more simply.
- **Splitting the repo or the pipeline:** one of each suits two people.

## Worth preserving

- Checkout re-prices from the database, never from the browser or the cache (`catalog/routes/products.ts:45-53`).
- Inventory's own writes lock the row and log the movement in one transaction (`reservations.ts`, `adjustments.ts`); F1 should copy that pattern.
- Charges and refunds send idempotency keys, and status changes are compare-and-set (`moveOrder`).
- The email queue has a dead-letter queue, and the seed script refuses non-local databases.

## Noticed in passing

- **SQL injection:** the admin orders list interpolates the `status` parameter into SQL (`routes/orders.ts`, the `WHERE o.status = '${status}'` line). It is behind the admin token, but fix it.
- **Discount limits:** `max_uses` is checked before payment and incremented after, with no guard, so a limited code can be overused.
- **IAM:** one role with `s3:*`, `sqs:*` and `secretsmanager:*` on every resource serves all three services (`main.tf:266-271`).
- **Migrations:** `migrate.sh` applies a migration and records it in separate steps, so a failure between them reruns the file on the next deploy.

## Not covered

The `shopfront-mailer` repository, Tillpoint's actual behaviour, the live AWS account, and the web app beyond the checkout page. I did not run the tests or the services.