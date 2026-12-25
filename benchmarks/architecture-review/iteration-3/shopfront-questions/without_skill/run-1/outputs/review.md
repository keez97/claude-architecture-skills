I've read through the services, migrations, Terraform, deploy workflow and the architecture doc. These are the things the repo can't tell me:

1. **What is prompting the review, and who will read it?** For example a post-Christmas retrospective, planning next year's work, or a specific worry. This decides what I put first.

2. **Is the three-service split open to question?** The doc says each service owns its data and deploys independently. In practice they share one database, orders writes directly to the inventory tables (`services/orders/src/stock.ts`), and every merge rolls out all three together. I can recommend either enforcing the boundaries or collapsing them. Have you ever actually scaled or released one service on its own?

3. **What has gone wrong in production, especially this December?** I'm thinking of oversold items, orders stuck in `pending` with stock already taken, customers charged without the order being marked paid, or outages during a deploy. Checkout does these steps without a transaction or any undo, so I want to know whether that is a theoretical risk or one you've already been cleaning up by hand.

4. **What is expected to change over the next year or two?** Order volume, customer accounts, a second stock location or till integration, marketplaces, more developers. A design that fits 300 orders a day and two people may not be worth changing if none of that is coming.

5. **What does the business actually tolerate for downtime and data loss?** The doc accepts an availability-zone outage. Does the shop owner still agree, including in the two weeks before Christmas? Has a database restore ever been tested?

6. **What is the live state of a few things I can only see on paper?**
   - Is the `db_password` committed in `terraform.tfvars` the real production one?
   - Is the database actually reachable from the internet, as the Terraform says (public, open to `0.0.0.0/0`)? If so, is that deliberate, so the deploy workflow and Niamh's laptop can reach it?
   - Where does the Terraform state live? No backend is configured, so I assume Niamh's machine.
   - What exists in AWS outside this repo: alarms, the "daily log digest", DNS, the mailer Lambda?

7. **What are the hard constraints on any recommendations?** Is the "well under €100 a month" bill a ceiling? Roughly how much developer time could go on structural work rather than features?

8. **Is anything out of scope?** For instance the web app, the `shopfront-mailer` repo or the Tillpoint integration. On Tillpoint, do they offer webhooks, since that affects what I'd suggest for payment reconciliation?