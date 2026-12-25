# Shopfront

The online store for [Thistle & Kiln](https://shop.thistleandkiln.example), a homeware shop in Galway. Customers
browse the catalogue, pay by card and track their orders; the shop team manages products, stock and dispatch from
the admin pages.

## At a glance

- About 180 products across five categories.
- 40 to 60 orders on a normal day. December is the busy month and peaks at around 300 orders a day in the two
  weeks before Christmas.
- Two developers. Niamh looks after the services and infrastructure; Tomás is mostly on the web app.
- Hosted on AWS in `eu-west-1`.

## What is in the repository

```
services/catalog      products, categories and search
services/orders       checkout, payment, order history and the order admin
services/inventory    stock levels, adjustments and stock held for customers
web                   the React app: shop, basket, checkout and admin pages
packages/shared-types types for the data the services exchange
db/migrations         SQL migrations, applied in order
infra/terraform       AWS infrastructure
scripts               database helpers
docs/architecture.md  how the pieces fit together and why
```

It is one npm workspace. `npm install` at the root installs everything.

## Running it locally

You need Node 20, Docker and `psql`.

```bash
cp .env.example .env
npm install

docker compose up -d postgres
export DATABASE_URL=postgres://shopfront:shopfront@localhost:5432/shopfront
npm run migrate
npm run seed

docker compose up --build catalog orders inventory   # the three services on ports 4001 to 4003
npm run dev:web                                      # the web app on http://localhost:5173
```

The web app proxies `/api/catalog`, `/api/orders` and `/api/inventory` to the matching service. The admin pages
are at `/admin` and ask for the `ADMIN_TOKEN` from your `.env`.

Card payments go to the Tillpoint sandbox. Any card number starting `4242` is accepted there; a number starting
`4000` is declined.

To work on one service without Docker:

```bash
npm run dev --workspace @shopfront/orders
```

## Checks

```bash
npm run typecheck   # tsc across every workspace
npm test            # vitest across every workspace
```

Both run in CI before anything is deployed.

## Database changes

Add a numbered file with `./scripts/new-migration.sh describe_the_change`, write the SQL, and run
`npm run migrate`. Migrations are plain SQL, run once each, in filename order. Never edit one that has been
deployed; add another.

## Deploying

Merging to `main` runs `.github/workflows/deploy.yml`: type-check and test, apply migrations, build and roll out
the services, then publish the web app. A deploy takes about eight minutes. There is no staging environment; use
the Tillpoint sandbox key locally to try a checkout end to end before merging.

Infrastructure lives in `infra/terraform`. Niamh applies it from her machine:

```bash
cd infra/terraform
terraform init
terraform plan
terraform apply
```

## Emails

The services do not send email themselves. The orders service puts a message on the `shopfront-order-emails`
queue and the mailer Lambda, which lives in the `shopfront-mailer` repository, turns it into an email.

## Conventions

- TypeScript in strict mode everywhere.
- Money is an integer number of cents. Prices include VAT.
- Every service returns errors as `{ "error": { "code", "message", "details" } }`.
- Request bodies and query strings are validated with zod at the edge of each service.
- SQL is written by hand with parameters, in each service's own modules.
- Tests sit next to the code as `*.test.ts`.
