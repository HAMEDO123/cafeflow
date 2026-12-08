import type { NextRequest } from "next/server";
import { handle, readJson } from "@/server/http";
import { offlineRefundSchema, syncOfflineRefund } from "@/server/pos-offline";

/**
 * POST /api/pos/offline/refund {pass, clientId, orderId, itemIds | lineIndexes | amount, reason, at, approval}:
 * uploads one refund given offline. Authorized by its offline pass. Sending the same clientId again is a no-op.
 */
export const POST = handle(async (req: NextRequest) => syncOfflineRefund(await readJson(req, offlineRefundSchema)));
