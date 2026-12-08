import type { NextRequest } from "next/server";
import { handle, readJson } from "@/server/http";
import { offlineSaleSchema, syncOfflineSale } from "@/server/pos-offline";

/**
 * POST /api/pos/offline/sync {pass, clientId, localNumber, soldAt, lines, payment}: uploads one sale
 * rung up offline. Authorized by its offline pass (not the session), so a till can upload after the
 * cashier signed out. Sending the same clientId again returns the same order ({duplicate: true}).
 */
export const POST = handle(async (req: NextRequest) => syncOfflineSale(await readJson(req, offlineSaleSchema)));
