ALTER TABLE "orders" ADD COLUMN "offline" jsonb;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "client_id" uuid;--> statement-breakpoint
CREATE INDEX "refunds_client_idx" ON "refunds" USING btree ("client_id");