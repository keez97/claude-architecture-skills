CREATE TYPE "award_code" AS ENUM ('hospitality', 'restaurant', 'fast_food', 'none');
--> statement-breakpoint
CREATE TYPE "pay_period" AS ENUM ('weekly', 'fortnightly');
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "region" text DEFAULT 'NSW' NOT NULL;
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "award" "award_code" DEFAULT 'hospitality' NOT NULL;
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "pay_period" "pay_period" DEFAULT 'weekly' NOT NULL;
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "pay_period_anchor" date DEFAULT '2024-01-01' NOT NULL;
--> statement-breakpoint
ALTER TABLE "venues" ALTER COLUMN "pay_period_anchor" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "venues" ADD COLUMN "accountant_email" text;
--> statement-breakpoint
CREATE TABLE "public_holidays" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id") ON DELETE cascade,
  "date" date NOT NULL,
  "name" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "payroll_exports" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id") ON DELETE cascade,
  "period_start" date NOT NULL,
  "period_end" date NOT NULL,
  "created_by" uuid NOT NULL REFERENCES "users"("id"),
  "sent_to" text,
  "sent_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "public_holidays_venue_date_idx" ON "public_holidays" ("venue_id", "date");
--> statement-breakpoint
CREATE INDEX "payroll_exports_venue_period_idx" ON "payroll_exports" ("venue_id", "period_start");
