import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseRange, resolveMediaPath } from "@/server/media";

const PUB = path.resolve("/srv/app/public");

describe("resolveMediaPath", () => {
  it("maps uploads and animations to files under public/", () => {
    expect(resolveMediaPath(["uploads", "menu", "x.webp"], PUB)).toEqual({ file: path.join(PUB, "uploads", "menu", "x.webp"), type: "image/webp" });
    expect(resolveMediaPath(["uploads", "menu-real", "a.JPG"], PUB)?.type).toBe("image/jpeg");
    expect(resolveMediaPath(["animations", "ready.mp4"], PUB)?.type).toBe("video/mp4");
    expect(resolveMediaPath(["animations", "empty.webm"], PUB)?.type).toBe("video/webm");
  });

  it("refuses other folders, traversal, hidden files and unknown types", () => {
    expect(resolveMediaPath(["secrets", "a.png"], PUB)).toBeNull();
    expect(resolveMediaPath(["uploads", "..", "..", ".env.png"], PUB)).toBeNull();
    expect(resolveMediaPath(["uploads", "..%2f", "a.png"].map(decodeURIComponent), PUB)).toBeNull();
    expect(resolveMediaPath(["uploads", "a\\..\\b.png"], PUB)).toBeNull();
    expect(resolveMediaPath(["uploads", ".hidden.png"], PUB)).toBeNull();
    expect(resolveMediaPath(["animations", "README.md"], PUB)).toBeNull();
    expect(resolveMediaPath(["uploads", "x.svg"], PUB)).toBeNull();
    expect(resolveMediaPath(["uploads"], PUB)).toBeNull();
  });
});

describe("parseRange", () => {
  it("parses byte ranges", () => {
    expect(parseRange(null, 100)).toBeNull();
    expect(parseRange("bytes=0-", 100)).toEqual({ start: 0, end: 99 });
    expect(parseRange("bytes=10-19", 100)).toEqual({ start: 10, end: 19 });
    expect(parseRange("bytes=90-500", 100)).toEqual({ start: 90, end: 99 });
    expect(parseRange("bytes=-10", 100)).toEqual({ start: 90, end: 99 });
  });
  it("flags unsatisfiable ranges", () => {
    expect(parseRange("bytes=100-", 100)).toBe("invalid");
    expect(parseRange("bytes=20-10", 100)).toBe("invalid");
    expect(parseRange("bytes=-0", 100)).toBe("invalid");
    expect(parseRange("items=1-2", 100)).toBeNull();
  });
});
