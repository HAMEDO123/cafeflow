ALTER TYPE "public"."order_type" ADD VALUE 'pickup';--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "pickup_token" text;--> statement-breakpoint
ALTER TABLE "branches" ADD COLUMN "pickup_active" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "branches" ADD CONSTRAINT "branches_pickupToken_unique" UNIQUE("pickup_token");