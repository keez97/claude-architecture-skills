# Architecture

## Overview

Shopfront is three small backend services and a single-page web app.

```
                 browser
                    |
                CloudFront
               /          \
        S3 (web app)     load balancer
                        /      |       \
                  catalog   orders   inventory
```

| Service   | Responsible for                                        | Port |
|-----------|--------------------------------------------------------|------|
| catalog   | Products, categories, search, product images           | 4001 |
| orders    | Checkout, payment, order history, discounts, reports   | 4002 |
| inventory | Stock levels, stock movements, stock held for customers| 4003 |

The split into three services was made at the start of the project so that the parts can be scaled and deployed
separately: the catalog takes almost all of the read traffic, checkout is the part that must not fall over in
December, and stock is changed by the shop team all day.

## Principles

1. **Each service is independently deployable.** Each has its own package, Dockerfile and ECS service, and can
   be built, released and rolled back without touching the other two.
2. **Each service owns its data.** Catalog owns `categories` and `products`. Orders owns `orders`, `order_items`
   and `discount_codes`. Inventory owns `inventory_items`, `stock_movements` and `reservations`. No service reads
   or writes another service's tables.
3. **Services talk to each other only over HTTP.** When orders needs a price it asks catalog; when it needs to
   know what is in stock it asks inventory. The JSON they exchange is described in `packages/shared-types`.
4. **The browser never decides a price.** Checkout re-prices the basket from the catalog on the server.

## Decisions

### Plain HTTP between services, no message broker

Calls between services are ordinary request and response. We looked at putting a queue between orders and
inventory and decided against it: at our volume a broker is one more thing to run and to understand, and a
synchronous call is easier to follow when something fails. The only queue in the system is the one the mailer reads, and
that is there because email can wait.

### One small instance of everything

Each service runs as a single Fargate task with a quarter of a vCPU, in one availability zone, next to a
`db.t4g.micro` database. There is no autoscaling. A normal day is 40 to 60 orders and the December peak is around
300, which this handles with room to spare. If an availability zone has a bad day the shop is down until it
recovers or we move it; for a business this size that is an acceptable trade for a bill of well under €100 a
month. RDS keeps seven days of backups.

### The catalog cache is in memory

Catalog responses are cached in the service process for 60 seconds (`services/catalog/src/cache.ts`) and cleared
when someone edits a product in the admin. Products change a few times a week, so a minute is plenty. We did not
add Redis: with one catalog task there is nothing to share a cache between, and it would be another service to
pay for and keep running.

### One repository, one pipeline

Everything is in this repository as npm workspaces, with a single GitHub Actions workflow. With two of us,
separate repositories and pipelines would be overhead with no benefit.

### Guest checkout only

There are no customer accounts. A customer finds an order with its number and the email address they used. The
shop team signs in to the admin pages with a shared admin token; there are three people who use it.

### Card details never reach us

The card field on the checkout page is hosted by Tillpoint. The browser gets a single-use token, the orders
service charges it, and we store only Tillpoint's charge reference.

## Request flow: placing an order

1. The web app posts the basket, address and payment token to `POST /api/orders/checkout`.
2. Orders asks catalog for the current name and price of each product.
3. Orders asks inventory whether each product is available in the quantity wanted.
4. Orders works out discount, delivery and total, saves the order and takes the goods out of stock.
5. Orders charges the card through Tillpoint and marks the order as paid.
6. Orders queues the confirmation email.

## Web app

React 18 with React Router, built by Vite. The basket is kept in the browser so it survives a refresh. Server
data is fetched with React Query. Admin pages live in the same app under `/admin`.

## Infrastructure

Terraform in `infra/terraform` describes everything: the VPC, the load balancer, the three ECS services, the
RDS instance, the S3 buckets for the web app and product images, the CloudFront distribution and the email queue.
Secrets are kept in Secrets Manager and passed to the tasks as environment variables.
