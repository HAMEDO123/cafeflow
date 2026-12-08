import "server-only";
import { readdir } from "node:fs/promises";
import path from "node:path";
import { ANIMATION_KEYS, type AnimationFiles, type AnimationKey } from "./animation-keys";

const EXTS = ["webm", "mp4"] as const;

/** Which status clips exist in public/animations/ (read per request, so dropping a file in works without a rebuild). */
export async function findAnimationFiles(): Promise<AnimationFiles> {
  let names: string[] = [];
  try {
    names = await readdir(path.join(process.cwd(), "public", "animations"));
  } catch {
    return {};
  }
  const out: AnimationFiles = {};
  for (const key of ANIMATION_KEYS as readonly AnimationKey[]) {
    const found: string[] = EXTS.filter((ext) => names.includes(`${key}.${ext}`));
    if (names.includes(`${key}-clear.webm`) && names.includes(`${key}-clear.webp`)) found.unshift("clear");
    if (found.length) out[key] = [...found];
  }
  return out;
}
