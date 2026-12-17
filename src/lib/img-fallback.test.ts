import { describe, expect, it } from "vitest";
import { nextSourceOnError, sourceChain } from "./img-fallback";

describe("sourceChain", () => {
  it("keeps order, drops blanks and repeats", () => {
    expect(sourceChain("blob:a", [null, "blob:b", "blob:a", "", "/api/photos/u/x.jpg"])).toEqual(["blob:a", "blob:b", "/api/photos/u/x.jpg"]);
  });
  it("starts from the first alt when the main source is missing", () => {
    expect(sourceChain(undefined, ["/api/photos/u/x.jpg"])).toEqual(["/api/photos/u/x.jpg"]);
  });
});

describe("nextSourceOnError", () => {
  it("walks the chain once and then stops", () => {
    const img = { dataset: {} as Record<string, string>, src: "blob:a" } as unknown as HTMLImageElement;
    const onError = nextSourceOnError(["blob:a", "blob:b", "https://x/c.jpg"]);
    onError({ currentTarget: img });
    expect(img.src).toBe("blob:b");
    onError({ currentTarget: img });
    expect(img.src).toBe("https://x/c.jpg");
    onError({ currentTarget: img });
    expect(img.src).toBe("https://x/c.jpg");
  });
});
