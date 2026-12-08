ALTER TABLE "tables" ADD CONSTRAINT "tables_id_branch_uq" UNIQUE("id","branch_id");--> statement-breakpoint
-- An order on a table is always at that table's branch (deleting the table only empties table_id).
ALTER TABLE "orders" ADD CONSTRAINT "orders_table_branch_fk" FOREIGN KEY ("table_id","branch_id") REFERENCES "public"."tables"("id","branch_id") ON DELETE SET NULL ("table_id") ON UPDATE no action;--> statement-breakpoint
-- A printed QR code stays with its branch, and an order with the branch it was placed at.
CREATE FUNCTION "cafeflow_branch_is_fixed"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.branch_id IS DISTINCT FROM OLD.branch_id THEN
    RAISE EXCEPTION '% % cannot move from branch % to branch %', TG_TABLE_NAME, OLD.id, OLD.branch_id, NEW.branch_id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER "tables_branch_fixed" BEFORE UPDATE OF "branch_id" ON "tables" FOR EACH ROW EXECUTE FUNCTION "cafeflow_branch_is_fixed"();--> statement-breakpoint
CREATE TRIGGER "orders_branch_fixed" BEFORE UPDATE OF "branch_id" ON "orders" FOR EACH ROW EXECUTE FUNCTION "cafeflow_branch_is_fixed"();
