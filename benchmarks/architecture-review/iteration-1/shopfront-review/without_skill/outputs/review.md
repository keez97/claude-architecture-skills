**Verdict:** the sizing is fine for 300 orders a day, and I would not add capacity. You will have problems in December, but they come from two other places: the database is open to the internet, and checkout loses stock and can double-charge when a payment fails or times out. This is from reading the code and Terraform; I ran nothing and have not seen the live AWS account.

## What I'd change, in order

### 1. Close the database (do this today)
- **What's wrong:** RDS is `publicly_accessible`, its security group allows 5432 from `0.0.0.0/0` (`infra/terraform/main.tf:138-143`, `:181`), and the master password is committed in `infra/terraform/terraform.tfvars`. That database holds every customer's name, email and address.
- **Fix:** rotate the password now and take it out of git (it stays in history, so the rotation is what counts). Then restrict the security group to the services' group.
- **Catch:** the deploy workflow runs migrations with `psql` from the GitHub runner, which is probably why the database is public. Move that step to a one-off ECS task inside the VPC before you close the group.

### 2. Fix checkout's failure paths (`services/orders/src/routes/checkout.ts:96-117`)
The order is saved and stock is taken, then the card is charged, with nothing to undo it if the charge fails.
- **Declined cards leak stock.** A 402 leaves the order `pending` with its stock gone, and nothing ever cleans up pending orders. Each retry takes stock again, so products drift to "out of stock" while sitting on the shelf.
- **Timeouts can double-charge.** No outbound `fetch` has a timeout. If Tillpoint is slow, the load balancer gives up after its default 60 seconds, the customer sees an error, and the charge may still succeed against a `pending` order. Clicking again creates a new order with a new idempotency key (`order-<id>`), so a second charge.
- **The last unit can sell twice.** Availability is checked over HTTP, then `takeStock` runs an unconditional `quantity - n` outside any transaction (`services/orders/src/stock.ts:33-46`), and nothing stops the quantity going negative.

Fixes, all small:
- Take stock in the same transaction as the order insert, with `WHERE quantity - reserved >= n`, and fail the order if no row updates. It is one database, so this is easy.
- On a decline, cancel the order and return the stock.
- Put a timeout of about 10 seconds on the Tillpoint call.
- Have the browser send an idempotency key per checkout attempt and store it with a unique index, so a retry returns the same order.
- Add a sweeper for orders that stay `pending` more than a few minutes: ask Tillpoint what happened, then mark paid or cancel and restock.

### 3. Add alarms
There are none in the Terraform. With one task per service and no alerting, you find out the shop is down from a customer. Add:
- ALB 5xx and unhealthy-host alarms.
- RDS CPU, storage and connection alarms.
- An alarm when the email dead-letter queue is not empty.
- An external uptime check.
- A log alarm on `payment provider error` and `could not queue email`.

### 4. Make deploys repeatable and reversible
- **No lockfile.** CI and the Dockerfiles run `npm install` against caret ranges, so the image can contain versions the tests never ran against. Commit `package-lock.json` and use `npm ci`.
- **No real rollback.** Task definitions pin `:latest` on a mutable tag. Deploy by the commit SHA you already push, so rolling back means pointing at the previous image.
- **Checkout has no automated test.** The tests cover pure functions only, and there is no staging. Add one integration test of checkout against the compose Postgres with a fake Tillpoint, covering success, decline and timeout.

### 5. Smaller hardening
- **SQL injection:** the admin order list builds SQL from `req.query.status` (`services/orders/src/routes/orders.ts:44`). It is behind the admin token, but it is a one-line fix.
- **IAM:** one role serves all three services with `s3:*`, `sqs:*` and `secretsmanager:*` on `*` (`main.tf:266-271`). Scope it to the two buckets, the queue and the three secrets.
- **Terraform state:** there is no backend block, so state lives on Niamh's laptop. Move it to S3.

### 6. Quiet season: merge the three services into one
The split does not deliver what `docs/architecture.md` says it does.
- **Not independent:** all three share one database, one login, one migration set and one pipeline that always deploys them together.
- **Rule already broken:** orders writes `inventory_items` and `stock_movements` directly, against principles 2 and 3.
- **Less reliable checkout:** it calls catalog and inventory through the public load balancer, so it needs all three services up.
- **Duplication:** `http.ts`, `db.ts` and `logger.ts` are copied into each service.

One service with three modules gives you real transactions, one image and one task. After step 2, orders no longer needs inventory during checkout, so this is cleanup, not a rescue. If you keep the split, at least update the doc to match the code.

## What I'd leave alone
- **Sizing:** single small tasks and a `db.t4g.micro` are enough for this load, with 30 pooled connections in total.
- **Single availability zone:** a reasonable, documented trade at this bill.
- **No broker, no Redis:** the right calls.
- **Catalog cache and server-side re-pricing:** both sound.
- **Shared admin token:** fine for three people.

## Assumptions
- **Timing:** commits run to 24 Dec 2026 and my clock says 25 Dec, so I took "December is coming" to mean the next one. If you are in the peak now, do steps 1 and 3 only, and ship step 2 with care.
- **Repo access:** I assumed the repo is private. If it has ever been public or widely shared, treat the database as exposed.
- **Tillpoint:** I assumed it lets you look up a charge by reference or idempotency key, or sends webhooks. The sweeper in step 2 depends on that.
- **Traffic:** I assumed roughly tens of requests per second at peak, extrapolated from 300 orders a day. A marketing spike well beyond that would change the sizing answer.
- **Not reviewed:** the mailer Lambda (separate repo) and whether a backup restore has ever been tested.