import type { NextRequest } from "next/server";
import { z } from "zod";
import { handle, intParam, readJson, staffActor } from "@/server/http";
import { applyEffectsToSameOptions, effectsSchema, saveOptionEffects } from "@/server/stock-admin";

type Ctx = { params: Promise<{ id: string }> };

/** PUT /api/inventory/option-effects/:optionId {effects:[{kind: add|replace, itemId, replacesItemId?, qty?}], applyToSame?} */
export const PUT = handle(async (req: NextRequest, { params }: Ctx) => {
  const { actor } = await staffActor(req, ["admin", "stock"]);
  const optionId = intParam((await params).id);
  const body = await readJson(req, effectsSchema.extend({ applyToSame: z.boolean().optional() }));
  const effects = await saveOptionEffects(actor, optionId, body);
  const copied = body.applyToSame ? await applyEffectsToSameOptions(actor, optionId) : 0;
  return { effects, copied };
});
