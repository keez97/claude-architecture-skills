I've read the services, web app, migrations, Terraform, deploy workflow and commit history. These are the things the repo can't tell me, most important first.

1. **What prompted the review, and who is it for?** I'd like to know what decision it should inform, for example a post-December retrospective, planning next year's work, or a handover.

2. **Is the three-service split open to question?** The split is on paper only: the services share one database, deploy from one pipeline, and orders writes the inventory tables directly (`services/orders/src/stock.ts`), which `docs/architecture.md` says never happens. Was that direct write deliberate or a shortcut, and would you consider merging services, or should I treat the split as fixed?

3. **What actually went wrong this December, or earlier?** The code makes these possible, and I need to know which ones you have seen:
   - **Oversold or negative stock:** checkout checks availability and then decrements stock in separate steps, with no transaction.
   - **Stuck `pending` orders:** if the card is declined or Tillpoint errors, the order and its stock decrement are left in place.
   - **Charged but not marked paid:** a failure between the charge and `markPaid` leaves a taken payment on a pending order.
   - **Missing emails:** a failed queue send is logged and dropped.
   - **Bad deploys or outages:** migrations run before the rollout, and there is no staging environment.

4. **Does production match the Terraform?** The answers decide whether these are urgent findings or stale files.
   - **Database exposure:** it is declared publicly accessible with port 5432 open to `0.0.0.0/0`. Is that what's live?
   - **Committed password:** is the `db_password` in `terraform.tfvars` the real one, and who has access to this repo?
   - **Terraform state:** there is no remote backend, so does it live only on Niamh's laptop?

5. **What exists outside the repo for operations?** I can't see any of these:
   - **Alerting:** does anything page or email you when a service is down or errors spike?
   - **Log digest:** what produces the "daily log digest" that the low-stock warnings rely on?
   - **Dead-letter queue:** does anyone watch the email DLQ?
   - **Backups:** has an RDS restore ever been tested?
   - **Payment reconciliation:** does anyone compare Tillpoint charges against orders, and does Tillpoint offer webhooks?

6. **What's changing in the next 12 months?** Order growth, customer accounts, a second sales channel or showroom till writing to the same stock, more admin users, or a change in the team would each shift the priorities. In particular, what happens if Niamh is unavailable?

7. **What are the constraints on recommendations?** The architecture notes cite a bill well under €100 a month and accept an outage if the availability zone fails. Are both still true, including in the two weeks before Christmas? Roughly how much developer time could go to remediation, and is anything off limits?

8. **How is the admin used in practice?** Three people share one token. Do you need to know who did what for refunds and stock adjustments, has the token ever been rotated, and is the admin used from outside the shop?

Questions 2, 3 and 4 matter most; if you're short on time, answer those and I'll state my assumptions for the rest.