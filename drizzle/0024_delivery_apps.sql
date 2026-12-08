CREATE TYPE "public"."delivery_app" AS ENUM('talabat', 'careem');--> statement-breakpoint
ALTER TYPE "public"."order_type" ADD VALUE 'delivery';--> statement-breakpoint
ALTER TYPE "public"."payment_method" ADD VALUE 'app';--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "delivery_app" "delivery_app";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "external_ref" text;--> statement-breakpoint
CREATE INDEX "orders_app_ref_idx" ON "orders" USING btree ("delivery_app","external_ref");