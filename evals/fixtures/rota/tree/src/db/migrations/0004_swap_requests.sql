CREATE TYPE "swap_status" AS ENUM ('open', 'accepted', 'approved', 'declined', 'cancelled', 'expired');
--> statement-breakpoint
CREATE TABLE "swap_requests" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id") ON DELETE cascade,
  "shift_id" uuid NOT NULL REFERENCES "shifts"("id") ON DELETE cascade,
  "requested_by" uuid NOT NULL REFERENCES "venue_members"("id") ON DELETE cascade,
  "accepted_by" uuid REFERENCES "venue_members"("id") ON DELETE set null,
  "status" "swap_status" DEFAULT 'open' NOT NULL,
  "note" text,
  "decided_by" uuid REFERENCES "users"("id"),
  "decided_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "swap_requests_venue_status_idx" ON "swap_requests" ("venue_id", "status");
--> statement-breakpoint
CREATE INDEX "swap_requests_shift_idx" ON "swap_requests" ("shift_id");
