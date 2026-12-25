CREATE TYPE "member_role" AS ENUM ('owner', 'manager', 'staff');
--> statement-breakpoint
CREATE TYPE "employment_type" AS ENUM ('full_time', 'part_time', 'casual');
--> statement-breakpoint
CREATE TABLE "users" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "email" text NOT NULL,
  "name" text NOT NULL,
  "phone" text,
  "password_hash" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "token_hash" text NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "venues" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "timezone" text NOT NULL,
  "week_starts_on" integer DEFAULT 1 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "venue_members" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id") ON DELETE cascade,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE cascade,
  "role" "member_role" DEFAULT 'staff' NOT NULL,
  "position" text DEFAULT 'Floor' NOT NULL,
  "employment_type" "employment_type" DEFAULT 'casual' NOT NULL,
  "hourly_rate" integer DEFAULT 0 NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "joined_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_idx" ON "users" (lower("email"));
--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_hash_idx" ON "sessions" ("token_hash");
--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" ("user_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "venue_members_venue_user_idx" ON "venue_members" ("venue_id", "user_id");
--> statement-breakpoint
CREATE INDEX "venue_members_user_idx" ON "venue_members" ("user_id");
--> statement-breakpoint
CREATE TYPE "rota_status" AS ENUM ('draft', 'published');
--> statement-breakpoint
CREATE TABLE "rota_weeks" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id") ON DELETE cascade,
  "week_start" date NOT NULL,
  "status" "rota_status" DEFAULT 'draft' NOT NULL,
  "published_at" timestamp with time zone,
  "published_by" uuid REFERENCES "users"("id")
);
--> statement-breakpoint
CREATE TABLE "shifts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id") ON DELETE cascade,
  "member_id" uuid NOT NULL REFERENCES "venue_members"("id") ON DELETE cascade,
  "date" date NOT NULL,
  "start_minutes" integer NOT NULL,
  "end_minutes" integer NOT NULL,
  "position" text NOT NULL,
  "status" "rota_status" DEFAULT 'draft' NOT NULL,
  "created_by" uuid REFERENCES "users"("id"),
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "rota_weeks_venue_week_idx" ON "rota_weeks" ("venue_id", "week_start");
--> statement-breakpoint
CREATE INDEX "shifts_venue_date_idx" ON "shifts" ("venue_id", "date");
--> statement-breakpoint
CREATE INDEX "shifts_member_date_idx" ON "shifts" ("member_id", "date");
