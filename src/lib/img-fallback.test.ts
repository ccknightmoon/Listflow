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

function fakeImg(src: string): HTMLImageElement {
  const img = { src, getAttribute: () => img.src };
  return img as unknown as HTMLImageElement;
}

describe("nextSourceOnError", () => {
  it("walks the chain once and then stops", () => {
    const img = fakeImg("blob:a");
    const onError = nextSourceOnError(["blob:a", "blob:b", "https://x/c.jpg"]);
    onError({ currentTarget: img });
    expect(img.src).toBe("blob:b");
    onError({ currentTarget: img });
    expect(img.src).toBe("https://x/c.jpg");
    onError({ currentTarget: img });
    expect(img.src).toBe("https://x/c.jpg");
  });
  it("starts over when the same <img> shows another item", () => {
    const img = fakeImg("blob:z");
    nextSourceOnError(["blob:z", "https://x/z.jpg"])({ currentTarget: img });
    expect(img.src).toBe("https://x/z.jpg");
  });
});
