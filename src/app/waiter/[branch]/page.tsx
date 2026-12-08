import { WaiterPortal } from "@/panel/waiter-portal";

export const dynamic = "force-dynamic";

/** A device's own link: /waiter/<branch>. */
export default async function Page({ params }: { params: Promise<{ branch: string }> }) {
  return <WaiterPortal slug={(await params).branch} />;
}
