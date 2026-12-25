ALTER TABLE "venues" ADD COLUMN "reminder_hours" integer DEFAULT 24 NOT NULL;
--> statement-breakpoint
ALTER TABLE "venue_members" ADD COLUMN "contracted_hours" integer;
--> statement-breakpoint
ALTER TABLE "swap_requests" ADD COLUMN "offered_to" uuid REFERENCES "venue_members"("id") ON DELETE set null;
