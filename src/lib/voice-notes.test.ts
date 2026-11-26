import { describe, expect, it } from "vitest";
import { measurementsText, parseVoiceNote } from "./voice-notes";

describe("voice notes", () => {
  it("pulls measurements, flaws and era from speech", () => {
    const r = parseVoiceNote("Pit to pit 22, length 28 and a half, small hole on the left cuff, light stain near the collar, 1990s, made in USA");
    expect(r.measurements).toEqual([{ name: "Pit to pit", value: "22 in" }, { name: "Length", value: "28.5 in" }]);
    expect(r.flaws).toEqual(["small hole on the left cuff", "light stain near the collar"]);
    expect(r.era).toBe("90s");
    expect(r.notes).toBe("made in USA");
    expect(measurementsText(r.measurements)).toBe("Measurements (taken flat): Pit to pit 22 in, Length 28.5 in");
  });
  it("handles jeans and nothing useful", () => {
    expect(parseVoiceNote("waist 32 inseam 30").measurements.map((m) => m.name)).toEqual(["Waist", "Inseam"]);
    expect(parseVoiceNote("")).toEqual({ measurements: [], flaws: [], era: null, notes: "" });
    expect(parseVoiceNote("great shirt y2k").era).toBe("Y2K");
  });
});
