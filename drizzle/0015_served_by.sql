ALTER TABLE "order_items" ADD COLUMN "accepted_by" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "served_by" integer;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_accepted_by_staff_id_fk" FOREIGN KEY ("accepted_by") REFERENCES "public"."staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_served_by_staff_id_fk" FOREIGN KEY ("served_by") REFERENCES "public"."staff"("id") ON DELETE set null ON UPDATE no action;