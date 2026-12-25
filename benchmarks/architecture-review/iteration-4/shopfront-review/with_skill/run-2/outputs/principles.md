# Architecture principles: Shopfront

Maintained by architecture-review. Edit freely; later reviews read this first.
Nothing here has been confirmed by a person yet: entries are either stated in
the repo's own docs or inferred from the code, and are labelled as such.

## Context
Online store for Thistle & Kiln: about 180 products, 40 to 60 orders on a
normal day, around 300 a day in the two weeks before Christmas. Two developers
(one on services and infrastructure, one mostly on the web app). AWS,
eu-west-1, a bill of well under €100 a month. (stated: README.md,
docs/architecture.md)

## Drivers (most important first)
1. A customer is never charged without a recorded, paid order, and never
   charged twice or a different amount from the one shown. (assumed,
   2026-12-25; follows from "checkout is the part that must not fall over in
   December")
2. Stock figures are right: the shop does not sell what it does not have, and
   stock is not lost to orders that never completed. (assumed, 2026-12-25)
3. Two people can run, change and deploy the whole thing, and either of them
   can do it alone. (inferred: one repo, one pipeline, no staging)
4. Cheap to run. (stated: docs/architecture.md, "One small instance of
   everything")

## Principles
- The browser never decides a price; checkout re-prices on the server.
  Source: stated, docs/architecture.md principle 4; holds in
  services/orders/src/routes/checkout.ts.
- Each table has one owner and one set of rules for changing it.
  Source: stated, docs/architecture.md principle 2. Not held today: orders
  writes inventory_items and stock_movements directly
  (services/orders/src/stock.ts).
- Services talk only over HTTP and are independently deployable.
  Source: stated, docs/architecture.md principles 1 and 3. Not held today:
  one database, one migration set, one pipeline that releases all three on
  every merge. The 2026-12-25 review recommends dropping this principle
  rather than restoring it; see Open questions.
- Money is integer cents; request bodies are validated with zod at the edge;
  SQL is hand-written with parameters; errors use one envelope.
  Source: stated, README.md conventions; seen across all three services.
- No infrastructure that the volume does not need (no broker, no Redis, no
  autoscaling). Source: stated, docs/architecture.md decisions.

## Accepted trade-offs
- Single task per service, single availability zone, no autoscaling. An AZ
  outage takes the shop down. Source: docs/architecture.md.
- Guest checkout only; one shared admin token for three staff.
  Source: docs/architecture.md.
- No staging environment; the Tillpoint sandbox is used locally.
  Source: README.md.
- A missed confirmation email does not fail the order.
  Source: services/orders/src/email.ts.

## Not worth reviewing
- `web/src/lib/countries.ts` (607 lines, static data, no commits in a year).

## Open questions
- When inventory is unreachable, should checkout fail (today's behaviour) or
  take the order and reconcile? (assumed: fail)
- Is "three independently deployable services" still a goal, or would one
  service with three modules be acceptable? (assumed: acceptable, since
  nothing is scaled or released separately today)
- Is the password in `infra/terraform/terraform.tfvars` the live database
  password? (assumed: yes)
- Does Tillpoint offer webhooks or a lookup of a charge by reference?
  (assumed: at least one of them)
- Is selling one or two units more than are on the shelf tolerable, or does
  the shop sell one-off pieces? (assumed: not tolerable)
