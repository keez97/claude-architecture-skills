# Architecture principles: Shopfront

Maintained by architecture-review. Edit freely; later reviews read this first.
Written 2026-12-25 with nobody available to answer questions, so every driver
marked "assumed" is a guess to confirm or correct.

## Context
Online store for Thistle & Kiln. About 180 products, 40 to 60 orders on a normal
day, around 300 a day in the two weeks before Christmas. Two developers. Three
Node services, one PostgreSQL database, a React app, all on AWS in eu-west-1.

## Drivers (most important first)
1. A customer is never charged without a paid order, and never charged twice. (assumed)
2. The shop never sells stock it does not have. (assumed; about 25 commits to
   `services/orders/src/stock.ts` are about getting the stock check right)
3. Checkout stays up through December. (stated, `docs/architecture.md`)
4. Two people can run and change it, for well under €100 a month. (stated, `docs/architecture.md`)

## Principles
- The browser never decides a price; checkout re-prices from the catalog.
  Source: stated in `docs/architecture.md`; holds in `services/orders/src/routes/checkout.ts`.
- No message broker between services; the only queue is for email.
  Source: stated in `docs/architecture.md`.
- One repository, one pipeline. Source: stated in `docs/architecture.md`.
- Hand-written parameterised SQL, zod validation at the edge of each service, one error shape.
  Source: stated in `README.md`; holds everywhere except the admin orders list.
- Each service owns its data and services talk only over HTTP.
  Source: stated in `docs/architecture.md`. Not true today: `services/orders/src/stock.ts`
  writes `inventory_items` and `stock_movements` directly. See open questions.
- Each service is independently deployable.
  Source: stated in `docs/architecture.md`. Not true today: `.github/workflows/deploy.yml`
  always builds and rolls out all three.

## Accepted trade-offs
- One small task per service, one availability zone, no autoscaling. Source: `docs/architecture.md`.
- In-memory catalog cache, no Redis. Source: `docs/architecture.md`.
- Guest checkout only; one shared admin token for three staff. Source: `docs/architecture.md`.
- No staging environment. Source: `README.md`.

## Not worth reviewing
- Nothing excluded.

## Open questions
- Should orders and inventory stay separate services? (review of 2026-12-25 recommends merging them)
- Is the "next busy season" December 2027? (assumed yes)
- Is the move of web pages to React Query still planned? (assumed yes, low priority)
- Does Tillpoint let you look up a charge by your own reference? (unknown; decides how
  uncertain payments are reconciled)
