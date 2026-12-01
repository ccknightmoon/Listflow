import { describe, it, expect } from "vitest";
import { classifyGraphqlFailure } from "./graphql";

describe("classifyGraphqlFailure", () => {
  it("ok when 200 with no errors", () => expect(classifyGraphqlFailure(200, undefined)).toBeNull());
  it("maps HTTP statuses", () => {
    expect(classifyGraphqlFailure(401, undefined)?.kind).toBe("auth");
    expect(classifyGraphqlFailure(403, undefined)?.kind).toBe("scope");
    expect(classifyGraphqlFailure(429, undefined)?.kind).toBe("rate");
    expect(classifyGraphqlFailure(500, undefined)?.kind).toBe("http");
  });
  it("a 200 can still carry errors", () => {
    expect(classifyGraphqlFailure(200, [{ message: "Insufficient permissions to fulfill the request: scope" }])?.kind).toBe("scope");
    expect(classifyGraphqlFailure(200, [{ message: "Invalid access token" }])?.reconnect).toBe(true);
    expect(classifyGraphqlFailure(200, [{ message: "Cannot query field 'foo' on type 'SellerListing'" }])?.kind).toBe("schema");
    expect(classifyGraphqlFailure(200, [{ message: "Listing ended", extensions: { category: "BUSINESS" } }])?.kind).toBe("business");
  });
});
