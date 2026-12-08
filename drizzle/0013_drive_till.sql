CREATE TYPE "public"."shift_kind" AS ENUM('counter', 'drive');--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "kind" "shift_kind" DEFAULT 'counter' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "shifts_one_drive_till_uq" ON "shifts" USING btree ("branch_id") WHERE "shifts"."kind" = 'drive' and "shifts"."closed_at" is null;