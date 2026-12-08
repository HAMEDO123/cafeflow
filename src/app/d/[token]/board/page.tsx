import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { publicOrigin, qrSvg } from "@/components/admin/qr";
import { DriveBoardScreen } from "@/components/drive/board-screen";
import { driveBoard, driveBranch } from "@/server/drive";
import { isAppError } from "@/server/errors";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "أرقام الدرايف ثرو", robots: { index: false } };

/** For a TV at the lane: the numbers being made, the ones ready, and the code to order. */
export default async function DriveBoardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const branch = await driveBranch(token).catch((err) => {
    if (isAppError(err) && err.status === 404) notFound();
    throw err;
  });
  const [board, origin] = await Promise.all([driveBoard(branch), publicOrigin()]);
  return <DriveBoardScreen token={token} branch={{ nameAr: branch.nameAr, nameEn: branch.nameEn }} initial={board} qr={await qrSvg(`${origin}/d/${token}`, 1)} />;
}
