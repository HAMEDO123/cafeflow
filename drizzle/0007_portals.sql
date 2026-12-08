ALTER TYPE "public"."staff_role" ADD VALUE 'stock';--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "portals" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "staff" ADD COLUMN "auth_changed_at" timestamp with time zone;--> statement-breakpoint
-- Waiters and cashiers could count stock until now: keep that as an extra portal (the owner can take it away).
UPDATE "staff" SET "portals" = ARRAY['stock'] WHERE "role" IN ('waiter', 'cashier');
