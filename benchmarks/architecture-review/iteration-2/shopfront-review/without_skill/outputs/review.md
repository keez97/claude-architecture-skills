**Verdict:** the architecture is fine for your load; 300 orders a day will not strain it. Your problems will come from what checkout does when something fails, and from how exposed the database is. I read the repo only; nothing was run or changed.

## What I'd change, in order

**1. Close the database exposure (this week).**
- The Postgres instance is `publicly_accessible` with port 5432 open to `0.0.0.0/0` (`infra/terraform/main.tf:138-143`, `:181`).
- Its master password is committed in `infra/terraform/terraform.tfvars`.
- Rotate the password, take it out of git, and restrict the security group to the services.
- The deploy workflow runs migrations from a GitHub runner, so it needs the public route. Migrations must move first, for example to a one-off ECS task.

**2. Make checkout safe when it fails (`services/orders/src/routes/checkout.ts:96-117`).** The order is saved, stock is taken, then the card is charged, as separate steps with nothing undoing them.
- **Declined cards leak stock.** A decline leaves a pending order with its stock already taken. Nothing returns it unless someone cancels the order by hand, so items show as sold out while still on the shelf.
- **Double charges.** If anything fails or times out after the charge, the customer sees an error and retries. The retry creates a new order with a new idempotency key, so the card is charged twice. No outbound call has a timeout, which makes this more likely on a slow day.
- **Overselling.** The availability check and the decrement are separate (`services/orders/src/stock.ts:16-46`), and nothing stops quantity going negative. Two buyers can both get the last item.
- **Fix:** take stock inside the order transaction with a conditional update (`WHERE quantity - reserved >= n`), and return it when the charge fails. Have the browser send an idempotency key per checkout attempt, add timeouts, and add a job that sweeps stale pending orders.

**3. Find out when it breaks.** There are no alarms in the Terraform at all.
- Add alarms for load balancer 5xx, unhealthy targets, the email dead-letter queue, and RDS CPU and storage.
- Add an external uptime check, so you hear about an outage before customers tell you.
- Do one test restore from an RDS backup.

**4. Tighten access.**
- All three services share one role with `s3:*`, `sqs:*` and `secretsmanager:*` on every resource (`main.tf:266-271`). Scope it per service.
- The admin order list builds SQL from the `status` query string (`services/orders/src/routes/orders.ts:44`). It is behind the admin token, but anyone with the token can run arbitrary SQL.
- Nothing rate-limits checkout or the discount-code check. Card-testing bots would hit both, and each decline also takes stock (item 2). A WAF rate rule covers it.

**5. Make deploys repeatable.**
- There is no `package-lock.json`, so every build resolves dependencies fresh.
- Services run the `:latest` image tag, so rollback means revert and wait eight minutes. Deploy by commit SHA instead.
- Terraform state is local on Niamh's machine. Move it to an S3 backend.
- Every merge to `main` goes straight to production with no staging. Add a manual approval step for December.

**6. Decide on redundancy before November.** Each service is one task in one zone, and checkout needs all three plus the database. Your doc accepts that trade knowingly. I'd still run two tasks of orders and turn on Multi-AZ for the database for the season, at roughly €25 a month extra.

**7. Merge the three services into one (optional, after the above).**
- The split isn't buying what the doc claims: one database, one pipeline that deploys all three together, and orders writes inventory's tables directly, against principle 2.
- Orders reaches catalog and inventory through the public load balancer.
- One service running two tasks across two zones would cost less than today's three single tasks and remove the cross-service failure modes.
- If you keep the split, at least update the doc to say orders owns the stock decrement.

## What I'd leave alone

The in-memory catalog cache, no message broker, guest checkout, the hosted card field, server-side pricing, and one repo with one pipeline are all right for two people.

## Assumptions

- "Next busy season" means December 2027, so you have months, not days.
- The 300 orders a day peak in the README is still about right; at several times that, I'd look at capacity too.
- The committed database password is the live one.
- Tillpoint honours the idempotency key and charges synchronously, as the client code implies.
- The mailer Lambda and the Tillpoint dashboard are outside this repo and I haven't seen them, including any alerting set up there.
- You have never done a test restore.