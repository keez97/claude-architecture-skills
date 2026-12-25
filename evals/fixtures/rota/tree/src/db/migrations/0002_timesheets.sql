CREATE TYPE "timesheet_status" AS ENUM ('open', 'submitted', 'approved', 'rejected');
--> statement-breakpoint
CREATE TYPE "timesheet_source" AS ENUM ('clock', 'rota', 'manual');
--> statement-breakpoint
CREATE TABLE "timesheets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "venue_id" uuid NOT NULL REFERENCES "venues"("id") ON DELETE cascade,
  "member_id" uuid NOT NULL REFERENCES "venue_members"("id") ON DELETE cascade,
  "shift_id" uuid REFERENCES "shifts"("id") ON DELETE set null,
  "clock_in" timestamp with time zone NOT NULL,
  "clock_out" timestamp with time zone,
  "break_minutes" integer DEFAULT 0 NOT NULL,
  "status" "timesheet_status" DEFAULT 'open' NOT NULL,
  "source" "timesheet_source" DEFAULT 'clock' NOT NULL,
  "note" text,
  "approved_by" uuid REFERENCES "users"("id"),
  "approved_at" timestamp with time zone,
  "rejected_reason" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "timesheets_venue_clock_in_idx" ON "timesheets" ("venue_id", "clock_in");
--> statement-breakpoint
CREATE INDEX "timesheets_member_clock_in_idx" ON "timesheets" ("member_id", "clock_in");
--> statement-breakpoint
CREATE INDEX "timesheets_shift_idx" ON "timesheets" ("shift_id");
