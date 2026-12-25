# Architecture principles: Shopfront

Maintained by architecture-review. Edit freely; later reviews read this first.
Nothing here has been confirmed by the team yet: entries are either stated in
`README.md` / `docs/architecture.md` or inferred or assumed by the 2026-12-25 review.

## Context
Online store for Thistle & Kiln: about 180 products, 40 to 60 orders on a normal day,
around 300 a day in the two weeks before Christmas. Two developers (services and
infrastructure; web app). AWS eu-west-1, one small instance of everything.

## Drivers (most important first)
1. A customer who pays gets an order, is charged once, and is charged the amount they
   were shown. (assumed, 2026-12-25)
2. Stock figures can be trusted: the shop does not sell what it does not have, and
   stock is not lost to orders that never completed. (assumed, 2026-12-25)
3. Checkout must not fall over in December. (stated, docs/architecture.md)
4. Two people can change, deploy, roll back and diagnose the system, and the bill
   stays well under EUR 100 a month. (stated, docs/architecture.md)

## Principles
- The browser never decides a price; checkout re-prices from the catalog.
  Source: stated; upheld in services/orders/src/routes/checkout.ts (priceLines).
- Card details never reach us; only Tillpoint's token and charge reference.
  Source: stated; upheld in web/src/lib/payments.ts.
- Money is integer cents; SQL is hand-written with parameters; request input is
  validated with zod at the edge. Source: stated in README; seen throughout
  (one exception: the admin order list builds SQL from the `status` query string).
- Each service owns its data and no service touches another's tables.
  Source: stated, but NOT upheld: services/orders/src/stock.ts has written
  `inventory_items` and `stock_movements` directly since 2025-10-31. See open questions.
- Each service is independently deployable. Source: stated, but not exercised: the
  one pipeline builds and rolls out all three on every merge.

## Accepted trade-offs
- Single availability zone, single task per service, no autoscaling.
  Source: docs/architecture.md ("One small instance of everything").
- No message broker between services; the only queue is for email.
  Source: docs/architecture.md.
- In-memory catalog cache, no Redis. Source: docs/architecture.md.
- One repository, one pipeline, no staging environment. Source: docs, README.
- Guest checkout only; one shared admin token for three staff. Source: docs.

## Not worth reviewing
- `web/src/lib/countries.ts` (607 lines of static data, no changes in a year).

## Open questions
- Stock ownership: should orders stop writing inventory's tables, or should the
  "each service owns its data" principle give way? (review assumed the principle
  gives way and recommended merging the three services into one deployable)
- Is there any plan to scale or release the services separately, or for a second
  team to own one? (assumed no)
- Does Tillpoint send webhooks, and is anything outside this repo reconciling
  charges against orders? (assumed no)
- Is the `db_password` in `infra/terraform/terraform.tfvars` the live production
  password? (assumed yes)
- Are per-product stock counts low enough that two customers regularly compete for
  the last units in December? (assumed yes)
