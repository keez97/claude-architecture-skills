ALTER TABLE "shifts" ADD COLUMN "break_minutes" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "note" text;
--> statement-breakpoint
ALTER TABLE "shifts" DROP CONSTRAINT "shifts_member_id_fkey";
--> statement-breakpoint
ALTER TABLE "shifts" ALTER COLUMN "member_id" DROP NOT NULL;
--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "venue_members"("id") ON DELETE set null;
