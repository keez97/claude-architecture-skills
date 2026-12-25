# Architecture principles: Shopfront

Maintained by architecture-review. Edit freely; later reviews read this first.
Companion to `docs/architecture.md`, which records the original decisions.

## Context
Online store for Thistle & Kiln: about 180 products, 40 to 60 orders on a normal day, around 300 a day at the
December peak. Two developers (one on services and infrastructure, one on the web app). Three Node services, one
PostgreSQL instance, one React app, all on AWS in eu-west-1.

## Drivers (most important first)
1. A customer is never charged without a recorded order, and an order never holds stock it did not pay for.
   (assumed, 2026-12-25; from "checkout is the part that must not fall over in December", `docs/architecture.md`)
2. Stock figures are right: the shop does not sell what it does not have. (assumed, 2026-12-25)
3. Two people can run, deploy and roll back the system, including in the busy month. (inferred from README and
   the "one repository, one pipeline" decision)
4. The bill stays small. (stated, `docs/architecture.md`, "well under €100 a month")

## Principles
- The browser never decides a price; checkout re-prices from the catalog.
  Source: stated in `docs/architecture.md`; holds in `services/orders/src/routes/checkout.ts`.
- Money is integer cents; SQL is hand-written with parameters; zod at the edge of each service.
  Source: stated in README; holds, with one exception in the admin orders list.
- No broker, no Redis, no autoscaling at this volume.
  Source: stated in `docs/architecture.md`.
- "Each service owns its data" and "services talk only over HTTP".
  Source: stated in `docs/architecture.md`. Not what the code does: `services/orders/src/stock.ts` writes
  `inventory_items` and `stock_movements` directly. See open questions.
- "Each service is independently deployable."
  Source: stated in `docs/architecture.md`. Not what the pipeline does: `.github/workflows/deploy.yml` builds and
  rolls out all three on every merge.

## Accepted trade-offs
- One task per service, one availability zone, single-AZ database. An AZ outage takes the shop down.
  Source: `docs/architecture.md`, "One small instance of everything".
- A shared admin token for the three people who use the admin pages. Source: `docs/architecture.md`.
- A missed email does not fail the request that triggered it. Source: comment in `services/orders/src/email.ts`.
- No staging environment. Source: README.

## Not worth reviewing
- `shopfront-mailer` (separate repository).

## Open questions
- Are three services still the goal, or is one database with one owner per table inside a single deployable
  acceptable? (assumed: open to merging after December)
- When a card charge has an unknown outcome, should stock stay held until a person checks? (assumed yes)
- Is the database password in `infra/terraform/terraform.tfvars` the live one? (assumed yes)
