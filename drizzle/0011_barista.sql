ALTER TYPE "public"."staff_role" ADD VALUE 'barista';--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "prepared_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "order_items" ADD COLUMN "prepared_by" integer;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_prepared_by_staff_id_fk" FOREIGN KEY ("prepared_by") REFERENCES "public"."staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_items_to_make_idx" ON "order_items" USING btree ("accepted_at") WHERE "order_items"."prepared_at" is null and "order_items"."status" = 'accepted';