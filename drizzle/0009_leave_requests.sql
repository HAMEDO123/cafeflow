CREATE TYPE "public"."hr_request_kind" AS ENUM('annual', 'sick', 'unpaid', 'departure');--> statement-breakpoint
CREATE TYPE "public"."hr_request_status" AS ENUM('pending', 'approved', 'rejected', 'cancelled');--> statement-breakpoint
CREATE TABLE "hr_requests" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "hr_requests_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"staff_id" integer NOT NULL,
	"branch_id" integer NOT NULL,
	"employee_id" integer,
	"kind" "hr_request_kind" NOT NULL,
	"from_date" date NOT NULL,
	"to_date" date NOT NULL,
	"from_min" smallint,
	"to_min" smallint,
	"note" text,
	"status" "hr_request_status" DEFAULT 'pending' NOT NULL,
	"reviewed_by" integer,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"replaced" jsonb,
	"seen_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "hr_employees" ADD COLUMN "staff_id" integer;--> statement-breakpoint
ALTER TABLE "hr_requests" ADD CONSTRAINT "hr_requests_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_requests" ADD CONSTRAINT "hr_requests_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_requests" ADD CONSTRAINT "hr_requests_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_requests" ADD CONSTRAINT "hr_requests_reviewed_by_staff_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "hr_requests_branch_idx" ON "hr_requests" USING btree ("branch_id","status");--> statement-breakpoint
CREATE INDEX "hr_requests_staff_idx" ON "hr_requests" USING btree ("staff_id","created_at");--> statement-breakpoint
CREATE INDEX "hr_requests_employee_idx" ON "hr_requests" USING btree ("employee_id","from_date");--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "hr_employees_staff_uq" ON "hr_employees" USING btree ("staff_id");