import { redirect } from "next/navigation";

/** Ordering from the bakery moved to the Orders page. Old links and bookmarks land there. */
export default function OrderFromBakeryPage() {
  redirect("/manager/orders?tab=bakery");
}
