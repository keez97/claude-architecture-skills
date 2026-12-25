CREATE TABLE "invites" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id") ON DELETE cascade,
  "email" text NOT NULL,
  "name" text NOT NULL,
  "role" "member_role" DEFAULT 'staff' NOT NULL,
  "position" text DEFAULT 'Floor' NOT NULL,
  "employment_type" "employment_type" DEFAULT 'casual' NOT NULL,
  "hourly_rate" integer DEFAULT 0 NOT NULL,
  "token_hash" text NOT NULL,
  "invited_by" uuid NOT NULL REFERENCES "users"("id"),
  "expires_at" timestamp with time zone NOT NULL,
  "accepted_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "invites_token_hash_idx" ON "invites" ("token_hash");
--> statement-breakpoint
CREATE INDEX "invites_venue_idx" ON "invites" ("venue_id");
--> statement-breakpoint
CREATE TYPE "availability_kind" AS ENUM ('available', 'preferred', 'unavailable');
--> statement-breakpoint
CREATE TYPE "time_off_status" AS ENUM ('pending', 'approved', 'declined');
--> statement-breakpoint
CREATE TABLE "availability" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id") ON DELETE cascade,
  "member_id" uuid NOT NULL REFERENCES "venue_members"("id") ON DELETE cascade,
  "weekday" integer NOT NULL,
  "start_minutes" integer NOT NULL,
  "end_minutes" integer NOT NULL,
  "kind" "availability_kind" DEFAULT 'unavailable' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "time_off_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id") ON DELETE cascade,
  "member_id" uuid NOT NULL REFERENCES "venue_members"("id") ON DELETE cascade,
  "start_date" date NOT NULL,
  "end_date" date NOT NULL,
  "reason" text,
  "status" "time_off_status" DEFAULT 'pending' NOT NULL,
  "decided_by" uuid REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "availability_member_idx" ON "availability" ("member_id", "weekday");
--> statement-breakpoint
CREATE INDEX "time_off_venue_status_idx" ON "time_off_requests" ("venue_id", "status");
--> statement-breakpoint
CREATE INDEX "time_off_member_idx" ON "time_off_requests" ("member_id", "start_date");
