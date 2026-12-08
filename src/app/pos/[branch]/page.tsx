import { PosPortal } from "@/panel/pos-portal";

export const dynamic = "force-dynamic";

/** A device's own link: /pos/<branch>. */
export default async function Page({ params }: { params: Promise<{ branch: string }> }) {
  return <PosPortal slug={(await params).branch} />;
}
