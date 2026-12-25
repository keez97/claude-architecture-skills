I've mapped the repo (about 7,100 lines, so I'm reading all of it rather than sampling) and run the change history. These five questions are the ones the code can't answer and that would change how I rank findings. Each has the assumption I'll use if you skip it.

**1. Is "each service owns its data" still the goal, or is the direct write the real design?**
`docs/architecture.md` says no service touches another's tables. But `services/orders/src/stock.ts` writes `inventory_items` and `stock_movements` directly, and has done since October 2025, a week after the doc was written. Orders only asks inventory over HTTP for the availability check.
- (a) The rule is the goal; the direct writes are a shortcut to remove.
- (b) The direct writes are fine; the doc is out of date.
- (c) Never really decided.

*Assumed if unanswered: (c), and I'll recommend which should give way.*

**2. Has the three-service split ever paid off in practice?**
The doc justifies it by separate scaling and deployment. In the repo, `deploy.yml` builds and rolls out all three on every merge, they share one database and one migration set, and 73% of inventory commits also touch orders. Have you ever deployed, rolled back or scaled one service on its own, or do you expect to need to? Is merging them on the table, or off-limits?

*Assumed if unanswered: never used independently, and merging is open for discussion.*

**3. What actually happens today when checkout fails halfway?**
Checkout saves the order as pending, takes the stock, then charges the card, as separate steps with no transaction. A declined card or a Tillpoint error leaves a pending order with the stock already removed, and I can't find anything that cleans those up apart from an admin cancelling by hand.
- Do the shop team notice and cancel these, or do they pile up?
- Did this bite during this December's peak (stock numbers that didn't match the shelf, pending orders nobody recognised)?

*Assumed if unanswered: nobody clears them systematically, and stock drift is a real cost.*

**4. How bad is selling something you don't have?**
The availability check and the stock decrement are separate, and the decrement doesn't lock the row or look at units held for showroom customers. Two simultaneous orders for the last item can both succeed. With about 180 products, are many of them one-offs or very low stock where that means a refund and an apology, or is stock usually deep enough that it's a rare nuisance?

*Assumed if unanswered: overselling is a real problem for some products, ranked just below losing or double-charging a payment.*

**5. What touches production that isn't in this repo?**
- Does anything besides the three services and the migration step read or write the database (the `shopfront-mailer` Lambda, reporting tools, people with `psql`)? The RDS instance is publicly accessible and open on 5432 to any address, and I'd like to know whether that's relied on or accidental.
- Where does the Terraform state live? There's no backend configured, so I'm reading it as on Niamh's machine only.
- Is the `db_password` in the committed `terraform.tfvars` the live one?

*Assumed if unanswered: nothing else uses the database, the public access is only for CI migrations and laptops, state is local to one machine, and the password is real.*

If there's anything planned for next year that would change the shape of the system (customer accounts, a second sales channel, a third developer, a much bigger December), tell me that too. I'll assume steady state otherwise.