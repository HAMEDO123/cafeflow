import { driveBoard, driveBranch } from "@/server/drive";
import { handle } from "@/server/http";

type Ctx = { params: Promise<{ token: string }> };

/** GET /api/d/:token/board  (public): the numbers being made and the ones ready */
export const GET = handle(async (_req, { params }: Ctx) => driveBoard(await driveBranch((await params).token)));
