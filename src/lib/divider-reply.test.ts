import { describe, expect, it } from "vitest";
import { parseDividerReply, parseSameReply } from "@/lib/divider-reply";

describe("parseDividerReply", () => {
  it("reads markers and fingerprints, dropping bad entries", () => {
    const r = parseDividerReply(JSON.stringify({ markers: [{ index: 2, code: " 101 " }, { index: 2, code: "x" }, { index: 9, code: "5" }], photos: [{ index: 0, shot: "front", type: "tee", colors: ["red"], print: false, fabric: "knit" }] }), 3);
    expect(r?.markers).toEqual([{ index: 2, code: "101" }]);
    expect(r?.fingerprints[0]?.type).toBe("tee");
    expect(r?.fingerprints[1]).toBeNull();
  });
  it("returns null for unusable text so the call is asked again", () => {
    expect(parseDividerReply("sorry, I can't", 3)).toBeNull();
    expect(parseDividerReply('{"photos": []}', 3)).toBeNull();
  });
  it("works without fingerprints (older answers)", () => {
    expect(parseDividerReply('```json\n{"markers": []}\n```', 2)).toEqual({ markers: [], fingerprints: [null, null] });
  });
});

describe("parseSameReply", () => {
  it("is only sure when it says so", () => {
    expect(parseSameReply('{"same": true, "sure": true}')).toEqual({ same: true, sure: true });
    expect(parseSameReply('{"same": false}')).toEqual({ same: false, sure: false });
    expect(parseSameReply("??")).toEqual({ same: false, sure: false });
  });
});
