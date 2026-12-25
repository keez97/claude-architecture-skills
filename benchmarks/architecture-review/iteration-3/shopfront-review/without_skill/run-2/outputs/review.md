**Verdict:** capacity is fine for 300 orders a day, but three things will hurt you before load does: the database is open to the internet, checkout can oversell and lose stock, and nothing alerts you when something breaks. This is from reading the code and Terraform only; I ran nothing and changed nothing.

## What I'd change, in order

**1. Close the database (this week).**
- **Exposure:** RDS is `publicly_accessible` with port 5432 open to `0.0.0.0/0` (`infra/terraform/main.tf:138-143,181`), and the master password is committed in `infra/terraform/terraform.tfvars`.
- **Fix:** rotate the password, take it out of git, and restrict the security group to the services' group.
- **Knock-on:** CI runs migrations from a GitHub runner, so migrations need to move inside the VPC, for example as a one-off ECS task.
- **Same pass:**
  - The shared task role has `s3:*`, `sqs:*` and `secretsmanager:*` on everything (`main.tf:269`); narrow it.
  - The admin order list builds SQL from the `status` query string (`services/orders/src/routes/orders.ts:44`); parameterise it.

**2. Make checkout correct with stock and money (a few days).** These are all in `services/orders/src/routes/checkout.ts:96-112` and `services/orders/src/stock.ts:33-44`.
- **Oversell:** availability is checked over HTTP, then stock is decremented later with an unconditional `UPDATE`. Two buyers of the last unit both succeed and quantity goes negative. The decrement also ignores `reserved`, so web orders can sell units held for showroom customers.
- **Leaked stock:** stock is taken before the card is charged. A declined card leaves the order `pending` with stock gone, and nothing releases it until someone cancels it by hand.
- **Charged but not paid:** if the charge succeeds and `markPaid` fails, the customer has paid for an order that stays `pending`, with no reconciliation.
- **No timeouts:** the calls to catalog, inventory and Tillpoint have none. A slow Tillpoint can make CloudFront return an error while the charge still goes through, and a retry then creates a second order and a second charge.
- **Fix:**
  - Decrement inside the order-creation transaction with `WHERE quantity - reserved >= $n`, and add a `CHECK (quantity >= reserved)`.
  - On payment failure, cancel the order and return the stock.
  - Add timeouts and a client-generated idempotency key for checkout.
  - Add a job that reconciles old `pending` orders against Tillpoint.

**3. Be able to see and undo failures (1–2 days).**
- **Alerting:** there are no alarms. Add them for 5xx responses, unhealthy targets, RDS CPU, storage and connections, and the email dead-letter queue.
- **Rollback:** task definitions run `:latest` and every merge restarts all three services. Deploy the commit-SHA tag and enable the ECS deployment circuit breaker.
- **Reproducible builds:** there is no `package-lock.json`, so CI and Docker builds install whatever is current. Commit one and use `npm ci`.
- **Terraform state:** there is no remote backend, so state lives on Niamh's laptop. Move it to S3.

**4. Collapse the three services into one (when convenient, not urgent).**
- **Why:** the split isn't delivering what `docs/architecture.md` claims. All three share one database, always deploy together, and orders already writes inventory's tables directly.
- **Cost today:** checkout needs catalog, inventory and a round trip through the public load balancer to be up, so it is less available than a single service would be.
- **Fix:** one deployable with the same three modules removes those hops, makes the fix in step 2 natural, and lets you run two tasks across two zones for about the same bill.

**5. Leave alone.** Task size, the in-memory cache, no Redis, no broker, guest checkout and the single repo are all right for your volume. Single-zone is a trade you made knowingly.

## Assumptions
- The Terraform matches what is deployed.
- The committed database password is the real one.
- Tillpoint honours idempotency keys and lets you look up a charge by reference.
- The volumes in the README are current.
- "Next busy season" is next December, so there is time for step 4. If a sale comes sooner, do steps 1–3 only.
- Effort figures are my estimates for one developer.

## Not reviewed
- The `shopfront-mailer` repository.
- The live AWS account.
- Web app code beyond the checkout page.
- Load testing.