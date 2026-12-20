import { describe, expect, it } from "vitest";
import { isNumberAspect, mergeAspects, numberAspectValue, parseAspectDefs, type AspectDef } from "./item-specifics";
import { buildAspectSchema } from "./aspect-schema";

const fabricWeight: AspectDef = { name: "Fabric Weight", required: false, recommended: false, mode: "FREE_TEXT", multi: false, values: [] };
const color: AspectDef = { name: "Color", required: false, recommended: true, mode: "FREE_TEXT", multi: false, values: ["Navy"] };

describe("number-only aspects (eBay error 21919323)", () => {
  it("keeps plain numbers, rounds to one decimal", () => {
    expect(numberAspectValue("5.3 oz")).toBe("5.3");
    expect(numberAspectValue("6")).toBe("6");
    expect(numberAspectValue("180 gsm")).toBe("180");
    expect(numberAspectValue("5.25")).toBe("5.3");
    expect(numberAspectValue("4,5 oz")).toBe("4.5");
  });
  it("drops words and zero", () => {
    for (const v of ["Heavy", "Heavyweight", "Midweight", "0", "0.0 oz", "", "about 5 oz", "1990s"]) expect(numberAspectValue(v)).toBeNull();
  });
  it("int format rounds to a whole number", () => {
    expect(numberAspectValue("5.6", { format: "int32" })).toBe("6");
  });
  it("Fabric Weight 'Heavy' is left blank instead of sent", () => {
    const r = mergeAspects([{ "Fabric Weight": ["Heavy"], Color: ["Navy"] }], [fabricWeight, color], { onlyKnown: true });
    expect(r.aspects["Fabric Weight"]).toBeUndefined();
    expect(r.aspects.Color).toEqual(["Navy"]);
    expect(r.dropped).toContainEqual({ name: "Fabric Weight", value: "Heavy" });
  });
  it("Fabric Weight '5.3 oz' goes as 5.3", () => {
    expect(mergeAspects([{ "Fabric Weight": ["5.3 oz"] }], [fabricWeight]).aspects["Fabric Weight"]).toEqual(["5.3"]);
  });
  it("by name even without category metadata", () => {
    expect(mergeAspects([{ "Fabric Weight": ["Heavy"] }], []).aspects["Fabric Weight"]).toBeUndefined();
  });
  it("reads eBay's aspectDataType NUMBER", () => {
    const defs = parseAspectDefs({ aspects: [{ localizedAspectName: "Thread Count", aspectConstraint: { aspectDataType: "NUMBER", aspectFormat: "int32", aspectMode: "FREE_TEXT" } }, { localizedAspectName: "Color", aspectConstraint: { aspectDataType: "STRING" } }] });
    expect(defs[0]).toMatchObject({ dataType: "NUMBER", format: "int32" });
    expect(defs[1].dataType).toBeUndefined();
    expect(isNumberAspect(defs[0])).toBe(true);
    expect(isNumberAspect(defs[1])).toBe(false);
    expect(mergeAspects([{ "Thread Count": ["Soft"] }], defs).aspects["Thread Count"]).toBeUndefined();
  });
  it("tells the AI to answer with a number", () => {
    const s = buildAspectSchema([fabricWeight]);
    expect(JSON.stringify(s.schema)).toContain("a number only");
  });
});
