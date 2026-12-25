**Verdict:** the architecture is fine for your size and will not have a capacity problem: 300 orders a day is one every five minutes. Your problems will be in two places: the database is open to the internet, and checkout can lose stock or leave a charged customer with an unpaid order. This is a read-through of the repo only; I ran nothing and changed nothing.

## What I'd change, in order

1. **Close the database and rotate its password (about a day).**
   - The database is publicly accessible and its security group allows port 5432 from anywhere (`infra/terraform/main.tf:138-143`, `:181`).
   - The master password is committed in `infra/terraform/terraform.tfvars`. Anyone with the repo can reach your customers' names, addresses and emails.
   - The catch is that the deploy workflow runs migrations from GitHub's runners, which is probably why it is open. Migrations would need to run inside the VPC, for example as a one-off ECS task.

2. **Make checkout safe when things go wrong (a few days).** The trouble is all in `services/orders/src/routes/checkout.ts:96-115` and `services/orders/src/stock.ts:33-46`.
   - **Declined cards strand stock.** The order is saved and stock taken before the card is charged. A decline or a Tillpoint error leaves a pending order holding the stock until someone cancels it by hand in the admin.
   - **Overselling is possible.** Availability is checked over HTTP, then stock is decremented unconditionally, outside a transaction, with no `quantity >= 0` constraint. Two buyers of the last item both succeed and stock goes negative.
   - **Charged but not paid.** If the service dies or times out between the charge and `markPaid`, the customer has paid and the order stays pending. Nothing reconciles it, and the outbound calls have no timeouts.
   - **The fix.** Put the order insert and a conditional decrement (`WHERE quantity - reserved >= $1`) in one transaction and put stock back when the charge fails. Add timeouts, and add a job or admin view that surfaces pending orders older than a few minutes.

3. **Add alarms (half a day).** Terraform defines none. Add them for load balancer 5xx and unhealthy targets, the email dead-letter queue, and database CPU and storage. Today you would learn checkout is down from a customer.

4. **Make deploys repeatable and reversible (half a day).**
   - There is no `package-lock.json`, and CI and the Dockerfiles run `npm install` against `^` ranges, so any deploy can pull in dependency versions you never tested.
   - Services run the mutable `:latest` tag, so rollback means a revert and another eight-minute pipeline. Deploy by commit SHA instead.
   - Terraform has no remote backend, so the state lives on Niamh's machine. Move it to S3.

5. **Small security fixes (an hour or two).**
   - The admin order list builds SQL from the `status` query string (`services/orders/src/routes/orders.ts:44`). It sits behind the admin token, but it is a one-line fix.
   - All three services share one role with `s3:*`, `sqs:*` and `secretsmanager:*` on everything (`infra/terraform/main.tf:269`). Narrow it to the bucket, queue and secrets each needs.

6. **After the season: merge the three services into one, or at least rewrite the doc.**
   - `docs/architecture.md` says each service owns its data and deploys independently. In practice they share one database and one login, orders writes inventory's tables directly, and every deploy restarts all three.
   - You pay the costs of separate services (three tasks, HTTP hops through the public load balancer, checkout needing all three up) without the independence.
   - One service with three modules would suit two developers better. It is not urgent, and the fix in step 2 works either way.

## What I'd leave alone

Single availability zone, one small task each, the in-memory catalog cache, no message broker, one repo and pipeline, and guest checkout are all reasonable at this volume. Your reasoning for them in the doc holds.

## Assumptions

- The busy season is next December, so you have months, not weeks. The order holds either way; with less time, do 1 to 3 only.
- The password in `terraform.tfvars` is the real production one and the Terraform matches what is deployed.
- README volumes are current (40-60 orders a day, 300 at peak).
- Tillpoint honours the idempotency key you send and can look up a charge by reference; the reconciliation in step 2 relies on that.
- I did not see the `shopfront-mailer` repo or the live AWS account.