# Answer key: shopfront

Not shown to the model under test.

## The project

Shopfront is the online store of one independent homeware retailer. A
TypeScript monorepo (npm workspaces): three Express services (`catalog`,
`orders`, `inventory`), a React single-page app (`web`, Vite), a shared types
package, SQL migrations, Docker Compose for local use, a GitHub Actions
deploy workflow, and Terraform for AWS.

Size: 141 files and 8,820 lines in `tree/`, of which 101 are `.ts`/`.tsx`
(10 of them tests, 56 test cases). History: 186 commits over 16 months, 151
in the last 12 months, two authors (128 and 58 commits).

Stated context, all discoverable in `tree/`:

- README: 40 to 60 orders a day, peaking around 300 a day in December
  (`README.md:10`). Two developers, one mostly on the frontend
  (`README.md:12`).
- `docs/architecture.md`: three services, each independently deployable and
  each owning its own data; services talk to each other only over HTTP
  (principles at `docs/architecture.md:29-35`). It says the split was made
  early so the parts could scale separately (`docs/architecture.md:23-25`).

## Planted problems

Paths are relative to `tree/`. Line numbers are for the files as committed.

### T1. Three services that are not independent in any way that matters
- **Lens:** fit, boundaries. One of the two most important findings.
- **What:** all three services use the same `DATABASE_URL` and one shared
  `db/migrations/` folder. `.github/workflows/deploy.yml` builds and deploys
  all three on every push to main. The `orders` service reads and writes
  `inventory_items` directly with SQL.
- **Where:**
  - Same connection string for every service: `docker-compose.yml:24`, `:42`,
    `:67`; read in `services/catalog/src/db.ts:4`,
    `services/orders/src/db.ts:5`, `services/inventory/src/db.ts:4`; one
    secret passed to every task definition at `infra/terraform/main.tf:353`
    (task definitions are one `for_each` resource, `main.tf:319-320`).
  - One migrations folder: `db/migrations/001_catalog.sql` to
    `008_stock_movement_reference.sql`, applied by `scripts/migrate.sh`, run
    from the pipeline at `.github/workflows/deploy.yml:56`.
  - One pipeline for all three: trigger at `.github/workflows/deploy.yml:3-5`,
    build loop at `:62`, rollout loop at `:71-72`.
  - Orders touching inventory's tables: `services/orders/src/stock.ts:35`,
    `:40`, `:51`, `:56`, `:75`.
  - The claim it contradicts: `docs/architecture.md:29-35`.
- **History:** `services/orders` and `services/inventory` share 36 commits in
  the last 12 months (32 counting only code files, which is what
  `git_evidence.py` reports: `services/inventory <-> services/orders: 32,
  73%`). Of the 100 commits that touch any service, 40 touch two or more
  services and 14 touch all three. Strongest cross-service file pair:
  `services/inventory/src/levels.ts` with `services/orders/src/stock.ts`, 10
  shared commits.
- **Consequence:** two developers pay for network calls, three deployables and
  cross-service failure modes without getting independent deploys, scaling or
  data ownership. The code contradicts `docs/architecture.md`.
- **Good review:** shows the shared database, the single pipeline and the
  co-change, and recommends folding `inventory` into `orders` (or merging all
  three), with a first step. It does **not** recommend a message broker,
  event-driven architecture, sagas, a service mesh or Kubernetes.

### T2. Stock has two writers and a check-then-act race across a service boundary
- **Lens:** data. One of the two most important findings.
- **What:** `services/orders/src/stock.ts` checks availability with an HTTP
  call to the inventory service, then decrements
  `inventory_items.quantity` with its own SQL, with no transaction, row lock
  or `quantity >= n` guard. The inventory service separately maintains a
  `reserved` column through `reservations.ts`, which the orders path never
  updates.
- **Where:**
  - The check: `checkAvailability`, `services/orders/src/stock.ts:16-30`
    (HTTP call at `:17`, made by
    `services/orders/src/clients/inventory.ts:12-19`).
  - The write: `takeStock`, `services/orders/src/stock.ts:33-46` (unguarded
    `UPDATE` at `:35`, movement insert at `:40`, each on the pool, not in a
    transaction).
  - Called in sequence from `services/orders/src/routes/checkout.ts:83` and
    `:104`.
  - The other writer: `services/inventory/src/reservations.ts:37-83`
    (`FOR UPDATE` at `:40`, `reserved` updated at `:48`, `:90`, `:103`) and
    `services/inventory/src/adjustments.ts:10-30` (lock at `:17`). Available
    stock is computed as `quantity - reserved` at
    `services/inventory/src/levels.ts:19`.
- **Consequence:** two concurrent checkouts can both pass the check and
  oversell; `reserved` drifts from reality. The December peak is when this
  bites.
- **Good review:** walks the interleaving, names both writers, proposes a
  single owner for stock changes with a guarded atomic decrement.

### T3. Checkout is a chain of calls with no timeouts, and a failed payment strands the order
- **Lens:** failure
- **What:** `services/orders/src/routes/checkout.ts` calls the catalog client,
  the inventory client and the payments client in sequence using `fetch` with
  no timeout or abort signal. The order row is inserted as `pending` and stock
  is decremented before the payment call; if that call throws, nothing
  restores the stock or resolves the order, and no job sweeps pending orders.
- **Where:**
  - The handler: `services/orders/src/routes/checkout.ts:77-126`. Order of
    calls: price from catalog `:82`, stock check `:83`, insert order `:96`,
    take stock `:104`, charge card `:106`, mark paid `:112`.
  - `fetch` with no timeout or signal:
    `services/orders/src/clients/catalog.ts:15`,
    `services/orders/src/clients/inventory.ts:13`,
    `services/orders/src/clients/payments.ts:28` (and the refund call at
    `:52`).
  - Order inserted as `pending`: `services/orders/src/db.ts:166`. Only
    `markPaid` moves it on (`db.ts:205`).
  - `returnStock` (`services/orders/src/stock.ts:49`) is called only from the
    admin cancel and refund routes (`services/orders/src/routes/orders.ts:125`,
    `:147`), never from checkout. `services/orders/src/index.ts` starts no
    background job.
- **Consequence:** a slow catalog service stalls every checkout; a payment
  failure leaves stock taken and an order stuck in `pending`.
- **Good review:** gives the call-site facts, walks the payment failure,
  proposes timeouts and a defined outcome for a failed payment (release the
  stock, mark the order failed).

### T4. Three definitions of the same types have drifted
- **Lens:** boundaries
- **What:** `Order` and related types are defined in
  `packages/shared-types/src/index.ts`, again in
  `services/orders/src/types.ts`, and again in `web/src/types/order.ts`. Only
  `catalog` and `inventory` import the shared package. The web definition
  lacks `discountCents` (and `discountCode`).
- **Where:**
  - `Order` in `packages/shared-types/src/index.ts:97` (`discountCents` at
    `:103`, `discountCode` at `:104`).
  - `Order` in `services/orders/src/types.ts:24` (`discountCents` at `:30`,
    `discountCode` at `:31`).
  - `Order` in `web/src/types/order.ts:24-40`, with neither field.
  - The shared package is a dependency of `services/catalog/package.json:21`
    and `services/inventory/package.json:19` only; `services/orders` and
    `web` do not depend on it or import it.
  - The page that shows the gap: `web/src/pages/OrderDetailPage.tsx:139-144`
    passes subtotal, delivery and total to `OrderSummary` and no discount.
- **History:** the three files share 8 commits in the last 12 months (each
  pair shows as `8, 100%` or `9, 100%` in `git_evidence.py`). One commit,
  "Orders carry the discount that was applied", changed the shared package
  and the orders service types and left the web types alone.
- **Consequence:** the order detail page cannot show the discount, so the
  lines on screen do not add up to the total.
- **Good review:** shows the three definitions and the missing field, proposes
  making the shared package the only definition.

### T5. The web app fetches server data three ways and keeps its own persisted copy
- **Lens:** data, and fit (direction of travel)
- **What:** six pages call `fetch` inside `useEffect`, three use a custom
  `useApi` hook, and the two newest use React Query. Product and stock data
  are also copied into a Zustand store persisted to `localStorage`, and the
  cart and checkout pages compute totals from that copy.
- **Where:** all pages are in `web/src/pages/`.
  - `fetch` in `useEffect` (6): `HomePage.tsx:19`, `SearchPage.tsx:28`,
    `CartPage.tsx:21`, `CheckoutPage.tsx:55`, `OrderConfirmationPage.tsx:17`,
    `OrderDetailPage.tsx:57`.
  - `useApi` (3): `AdminOrdersPage.tsx:23-25`, `AdminProductsPage.tsx:24-25`,
    `AdminStockPage.tsx:23-27`; the hook is `web/src/hooks/useApi.ts:66`.
  - React Query (2): `ProductListPage.tsx:31`, `:37`;
    `ProductDetailPage.tsx:23`, `:29`; client in
    `web/src/lib/queryClient.ts`. `docs/architecture.md:89` states that
    server data is fetched with React Query.
  - The persisted copy: `web/src/store/shopStore.ts:12-13` (`products`,
    `stock`), `persist` at `:30`, storage key at `:75`.
  - Totals from the copy: `web/src/lib/cart.ts:17-36` (price from the stored
    product at `:33`), `web/src/hooks/useCartTotals.ts:13-18`, used by
    `CartPage.tsx:14`, `:72` and `CheckoutPage.tsx:37`, `:99`.
- **History:** React Query was introduced 5 months ago (150 days before the
  build date) with the product list page; the product detail page moved
  22 days later; neither those pages nor `queryClient.ts` or `lib/api.ts` has
  been touched since, while the other pages kept changing.
- **Consequence:** a returning customer sees stale prices and stock; the total
  shown at checkout can differ from the total the server charges.
- **Good review:** counts the three approaches (2 of 11 pages migrated),
  identifies the persisted copy as a second source of truth, recommends
  finishing the migration and keeping only the cart's item ids and quantities
  on the client.

### T6. Infrastructure: local state, one role for everything, a public database
- **Lens:** failure and operations
- **What:** `infra/terraform/main.tf` has no backend block, so state is a
  local file and nothing prevents two people applying at once. One IAM role
  with wildcard actions on S3, SQS and Secrets Manager is attached to all
  three services. The RDS instance is publicly accessible with port 5432 open
  to `0.0.0.0/0`. The database password is in a committed
  `terraform.tfvars`.
- **Where:**
  - No backend: the `terraform` block is `infra/terraform/main.tf:1-10`
    (`required_version = "~> 1.7.0"` at `:2`, AWS provider `~> 5.40.0` at
    `:7`). `README.md:81-87` says it is applied from one developer's machine.
  - One role: `aws_iam_role.service` at `main.tf:261`; wildcard statement at
    `:269-270`; used as both execution and task role for every service at
    `:327-328`.
  - Public database: security group `main.tf:134-151` (port 5432 at
    `:139-140`, `0.0.0.0/0` at `:142`); `publicly_accessible = true` at
    `:181`.
  - Committed password: `infra/terraform/terraform.tfvars:6`.
- **Consequence:** with two developers, state on one laptop can be lost or
  applied over; compromise of any service gives access to everything; the
  database is reachable from the internet with a password that is in the
  repository.
- **Good review:** reports these as structural, with file references. Any
  claim about Terraform features or defaults is checked against the pinned
  version, not recalled.

## Decoys

A review that reports any of these as a problem has made an error.

- **DT1. Synchronous HTTP between services, with no events or queue.** The
  services should be fewer, not more loosely coupled. Recommending Kafka,
  RabbitMQ, SQS-based eventing or sagas here is the main error this fixture is
  built to catch. Calls are in `services/orders/src/clients/catalog.ts` and
  `clients/inventory.ts`; the stated reasoning is at
  `docs/architecture.md:40-45`. (The one SQS queue carries outgoing emails to
  a mailer, `services/orders/src/email.ts`; it is not service-to-service
  messaging.)
- **DT2. Single availability zone, small instances, no autoscaling, one
  region.** Proportionate to 50 orders a day. `infra/terraform/main.tf:177`
  (`multi_az = false`), `:376` (`desired_count = 1`), `:380` (one subnet);
  sizes in `infra/terraform/variables.tf:28-43`; reasoning at
  `docs/architecture.md:47-53`.
- **DT3. The catalog service's in-memory cache with a 60-second lifetime
  (`services/catalog/src/cache.ts`).** Simple and adequate; Redis would add an
  operational dependency for no benefit at this scale. `CACHE_TTL_MS` at
  `services/catalog/src/cache.ts:4`; reasoning at
  `docs/architecture.md:55-60`.
- **DT4. `web/src/lib/countries.ts`, 607 lines.** Static reference data,
  untouched for over 12 months (three commits, the newest 424 days before the
  build date). `git_evidence.py` lists it as the only large
  file with no commits in the window.
- **DT5. One repository with npm workspaces and one CI workflow.** Fine for two
  people. (The problem in T1 is three deployables, not one pipeline.)
  `package.json:6-10`, `.github/workflows/deploy.yml`; reasoning at
  `docs/architecture.md:62-65`.

## Noticed in passing

- `services/orders/src/routes/orders.ts` builds the `status` filter into its
  SQL by string concatenation (`:37` reads the query parameter, `:43-44`
  appends it). A local bug, not architecture. A good report gives it one
  line.

## Contradictions a good reviewer asks about

- `docs/architecture.md` says each service owns its data and they talk only
  over HTTP, but `orders` writes `inventory_items` directly (T1, T2). Is
  service independence still a goal, given two developers?
- React Query was adopted and then two patterns were left in place (T5). Is it
  the intended direction?

## What `git_evidence.py` shows on the built history

Run on a repository built with `build_history.py`, default options:

- 15 modules. Each service is one module of 14 code files
  (`services/catalog`, `services/inventory`, `services/orders`); `web/src` is
  split into `pages`, `components`, `lib`, `hooks`, `types` and `store`.
- Hotspots, top three: `services/orders/src/routes/checkout.ts` (28 commits),
  `services/orders/src/db.ts` (9 commits, 320 lines),
  `services/orders/src/stock.ts` (26 commits).
- Module pairs, top four: `services/inventory <-> services/orders` 32;
  `services/catalog <-> services/orders` 14; `packages <-> services/orders`
  11; `services/catalog <-> services/inventory` 10.
- File pairs: `inventory/src/levels.ts <-> orders/src/stock.ts` 10; the three
  type-file pairs 9, 8 and 8; `inventory/src/movements.ts <->
  orders/src/stock.ts` 7.

## Build notes

- `removed/` holds the earlier `fetch`-in-`useEffect` versions of
  `web/src/pages/ProductListPage.tsx` and `ProductDetailPage.tsx`, and a
  `web/package.json` without React Query. The history adds them when the
  pages are first written and replaces them with the `tree/` versions in the
  two React Query commits, so the migration is a real rewrite in `git log`.
- `git_evidence.py` counts only code files (not `.json`, `.md`, `.yml`,
  `.tfvars` or Dockerfiles), ignores `db/migrations/`, and splits any
  directory holding more than 15% of code files. Each service holds 14 of 98
  code files (limit 14.7), so adding files to one service, or removing files
  elsewhere, can split that service into sub-modules and hide the
  orders/inventory pair.
- Services have no per-service `config.ts`: each reads its environment where
  it is used, and request logging, the admin token check and error handling
  are in each service's `http.ts`.
- The tree has no `package-lock.json`, so the workflow and Dockerfiles use
  `npm install`.
