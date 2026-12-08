ALTER TABLE "count_requests" ADD COLUMN "done_at" timestamp with time zone;--> statement-breakpoint
-- keep the oldest open call of each kind per table; the double taps are closed
UPDATE "waiter_calls" c SET "status" = 'done', "done_at" = now() WHERE c."status" = 'open' AND EXISTS (SELECT 1 FROM "waiter_calls" o WHERE o."table_id" = c."table_id" AND o."kind" = c."kind" AND o."status" = 'open' AND o."id" < c."id");--> statement-breakpoint
CREATE UNIQUE INDEX "waiter_calls_one_open_uq" ON "waiter_calls" USING btree ("table_id","kind") WHERE "waiter_calls"."status" = 'open';