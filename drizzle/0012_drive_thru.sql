ALTER TYPE "public"."order_type" ADD VALUE 'drive_thru';--> statement-breakpoint
CREATE TABLE "drive_guests" (
	"order_id" uuid PRIMARY KEY NOT NULL,
	"guest_key" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "drive_token" text;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "drive_active" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "drive_open" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "drive_number" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "car_info" text;--> statement-breakpoint
ALTER TABLE "drive_guests" ADD CONSTRAINT "drive_guests_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "drive_guests_key_idx" ON "drive_guests" USING btree ("guest_key");--> statement-breakpoint
CREATE UNIQUE INDEX "orders_branch_day_drive_uq" ON "orders" USING btree ("branch_id","business_date","drive_number");--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_driveToken_unique" UNIQUE("drive_token");