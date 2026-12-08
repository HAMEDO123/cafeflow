CREATE TYPE "public"."punch_source" AS ENUM('device', 'import', 'manual');--> statement-breakpoint
CREATE TYPE "public"."roster_kind" AS ENUM('shift', 'off', 'annual', 'sick', 'unpaid');--> statement-breakpoint
CREATE TABLE "attendance_commands" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "attendance_commands_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"device_id" integer NOT NULL,
	"command" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"done_at" timestamp with time zone,
	"result" text
);
--> statement-breakpoint
CREATE TABLE "attendance_device_users" (
	"device_id" integer NOT NULL,
	"code" text NOT NULL,
	"name" text,
	"employee_id" integer,
	CONSTRAINT "attendance_device_users_device_id_code_pk" PRIMARY KEY("device_id","code")
);
--> statement-breakpoint
CREATE TABLE "attendance_devices" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "attendance_devices_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"serial" text NOT NULL,
	"name" text DEFAULT '' NOT NULL,
	"branch_id" integer,
	"active" boolean DEFAULT false NOT NULL,
	"stamp" text DEFAULT '0' NOT NULL,
	"firmware" text,
	"last_seen_at" timestamp with time zone,
	"last_ip" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendance_punches" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "attendance_punches_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"branch_id" integer NOT NULL,
	"device_id" integer,
	"code" text,
	"employee_id" integer,
	"at" timestamp with time zone NOT NULL,
	"source" "punch_source" NOT NULL,
	"note" text,
	"created_by" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"voided_at" timestamp with time zone,
	"voided_by" integer,
	"void_note" text
);
--> statement-breakpoint
CREATE TABLE "hr_employees" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "hr_employees_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"name" text NOT NULL,
	"branch_id" integer NOT NULL,
	"job_title" text,
	"phone" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "hr_roster" (
	"employee_id" integer NOT NULL,
	"date" date NOT NULL,
	"kind" "roster_kind" NOT NULL,
	"shift_id" integer,
	"start_min" smallint,
	"end_min" smallint,
	"set_by" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "hr_roster_employee_id_date_pk" PRIMARY KEY("employee_id","date")
);
--> statement-breakpoint
CREATE TABLE "hr_shifts" (
	"id" integer PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "hr_shifts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"branch_id" integer NOT NULL,
	"name" text NOT NULL,
	"start_min" smallint NOT NULL,
	"end_min" smallint NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "attendance_commands" ADD CONSTRAINT "attendance_commands_device_id_attendance_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."attendance_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_device_users" ADD CONSTRAINT "attendance_device_users_device_id_attendance_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."attendance_devices"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_device_users" ADD CONSTRAINT "attendance_device_users_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_devices" ADD CONSTRAINT "attendance_devices_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_punches" ADD CONSTRAINT "attendance_punches_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_punches" ADD CONSTRAINT "attendance_punches_device_id_attendance_devices_id_fk" FOREIGN KEY ("device_id") REFERENCES "public"."attendance_devices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_punches" ADD CONSTRAINT "attendance_punches_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_punches" ADD CONSTRAINT "attendance_punches_created_by_staff_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_punches" ADD CONSTRAINT "attendance_punches_voided_by_staff_id_fk" FOREIGN KEY ("voided_by") REFERENCES "public"."staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_employees" ADD CONSTRAINT "hr_employees_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_roster" ADD CONSTRAINT "hr_roster_employee_id_hr_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."hr_employees"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_roster" ADD CONSTRAINT "hr_roster_shift_id_hr_shifts_id_fk" FOREIGN KEY ("shift_id") REFERENCES "public"."hr_shifts"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_roster" ADD CONSTRAINT "hr_roster_set_by_staff_id_fk" FOREIGN KEY ("set_by") REFERENCES "public"."staff"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "hr_shifts" ADD CONSTRAINT "hr_shifts_branch_id_branches_id_fk" FOREIGN KEY ("branch_id") REFERENCES "public"."branches"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "attendance_commands_device_idx" ON "attendance_commands" USING btree ("device_id","sent_at");--> statement-breakpoint
CREATE INDEX "attendance_device_users_employee_idx" ON "attendance_device_users" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_devices_serial_uq" ON "attendance_devices" USING btree ("serial");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_punches_device_uq" ON "attendance_punches" USING btree ("device_id","code","at") WHERE "attendance_punches"."device_id" is not null;--> statement-breakpoint
CREATE INDEX "attendance_punches_employee_idx" ON "attendance_punches" USING btree ("employee_id","at");--> statement-breakpoint
CREATE INDEX "attendance_punches_branch_idx" ON "attendance_punches" USING btree ("branch_id","at");--> statement-breakpoint
CREATE INDEX "hr_employees_branch_idx" ON "hr_employees" USING btree ("branch_id");--> statement-breakpoint
CREATE INDEX "hr_roster_date_idx" ON "hr_roster" USING btree ("date");--> statement-breakpoint
CREATE INDEX "hr_shifts_branch_idx" ON "hr_shifts" USING btree ("branch_id");