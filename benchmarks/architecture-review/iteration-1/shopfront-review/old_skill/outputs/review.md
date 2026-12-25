# Architecture review: Shopfront before the December peak

**Capacity is fine, but checkout will lose stock and can charge customers without a paid order, and the database is exposed to the internet.** None of this needs a re-architecture before the peak. This is from reading the repo only; I ran nothing and haven't seen the live AWS account.

## What is fine
- **Load:** 300 orders a day is roughly one every couple of minutes at peak. The quarter-vCPU tasks, the `db.t4g.micro` and the 60-second in-memory catalog cache handle that easily.
- **Decisions I'd keep:** no broker, no Redis, one repo, guest checkout, hosted card field, server-side re-pricing.

## What will hurt in December
1. **Failed payments leak stock.** Checkout takes stock, then charges the card (`services/orders/src/routes/checkout.ts:104-106`). If the charge is declined or errors, nothing puts the stock back and the order stays `pending` forever. Products will show "out of stock" while sitting on the shelf until someone cancels each pending order by hand.
2. **The last item can be sold twice.** Availability is checked over HTTP, then `takeStock` does an unconditional `quantity - n` with no transaction (`services/orders/src/stock.ts:33`). The table has no check that stops quantity going negative.
3. **A customer can be charged with no paid order, then charged again.** If the task dies or the request times out after Tillpoint accepts the charge, the order stays `pending` and no email is sent. A retry creates a new order with a new idempotency key, so it is a second charge. None of the outbound `fetch` calls has a timeout, which makes this more likely.
4. **You won't know any of this is happening.** Terraform defines no alarms. Email queue failures are logged and swallowed, and nothing watches the dead-letter queue.

## Security problems, independent of December
- **Database open to the internet.** It is `publicly_accessible` with port 5432 open to `0.0.0.0/0` (`infra/terraform/main.tf:142,181`). The master password is committed in `terraform.tfvars` and is the same user the services use.
- **SQL injection in the admin order list.** `status` is concatenated into the query (`services/orders/src/routes/orders.ts:44`). It sits behind the shared admin token, but anyone with the token gets the whole database.
- **Task role is too broad.** It allows `s3:*`, `sqs:*` and `secretsmanager:*` on everything.

## The structural point
The three services are not independent in practice:
- They share one database and one migration set.
- One pipeline deploys all three on every merge.
- Orders already writes inventory's tables directly, against principle 2 in `docs/architecture.md`.
- Checkout needs all three up, and reaches the other two through the public load balancer.

You pay the cost of a distributed system without getting the isolation. For two developers I'd merge them into one service with three modules, but after the peak, not before.

## What I'd change, in order

**Now (about a day):**
1. Rotate the database password and remove it from `terraform.tfvars`; treat the old one as leaked.
2. Parameterise the `status` filter in the admin order list.
3. Fix stock in checkout:
   - Take stock in one transaction with `WHERE quantity - reserved >= $n`, failing the order if no row updates.
   - Add `CHECK (quantity >= 0)` to `inventory_items`.
   - Return stock and cancel the order when the charge fails.
4. Add `AbortSignal.timeout` to the catalog, inventory and Tillpoint calls.

**Before the peak (two or three days):**

5. Send an idempotency key from the browser per checkout attempt, so a retry reuses the order and the charge.
6. Add a job that finds orders `pending` for more than about 15 minutes, checks the charge with Tillpoint, and either marks them paid or releases the stock.
7. Add alarms for load balancer 5xx, running task count, dead-letter queue depth, and RDS CPU, storage and connections.
8. Make deploys safe to roll back:
   - Commit a `package-lock.json` and use `npm ci`; there is no lockfile today.
   - Deploy images by commit SHA instead of `:latest`.
   - Agree a freeze on migrations for the two peak weeks.
9. Run migrations as a one-off ECS task, then close port 5432 to everything except the services. The database is public today so that GitHub Actions can reach it.

**January:**

10. Merge the three services into one. That removes the cross-service calls and lets checkout be a single transaction.
11. Move Terraform state to S3; today it lives only on Niamh's laptop. Copy the state file somewhere safe now.
12. Narrow the task role, do one test restore of an RDS backup, and consider a second orders task (about €10 a month).

## Assumptions
- Production matches the Terraform in the repo, and the committed `db_password` is or was the real one.
- The repo is private. If it is public, item 1 is an emergency.
- README volumes are right, with no flash-sale spike far above 300 orders a day.
- Tillpoint honours the `idempotency-key` header and has a way to look up a charge by reference.
- You have weeks before the peak, not days. If it is days, do items 1 to 4 and 7 only.
- The mailer Lambda lives in another repo and I did not review it.