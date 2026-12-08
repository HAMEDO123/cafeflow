ALTER TABLE "stock_transfers" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD COLUMN "confirmed_by" integer;--> statement-breakpoint
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_confirmed_by_staff_id_fk" FOREIGN KEY ("confirmed_by") REFERENCES "public"."staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- Receipts from before manager confirmation existed count as confirmed.
UPDATE "stock_transfers" SET "confirmed_at" = "received_at", "confirmed_by" = "received_by" WHERE "status" = 'received';
