import { describe, expect, it } from "vitest";
import { safePath, scrubLabel } from "./analytics-scrub.js";

describe("scrubLabel", () => {
  it("keeps plain button text", () => expect(scrubLabel("  Add to   cart ")).toBe("Add to cart"));
  it("removes emails", () => expect(scrubLabel("Send to jane.doe@example.com now")).toBe("Send to now"));
  it("removes phone numbers with separators", () => {
    expect(scrubLabel("Call +46 70 123 45 67")).toBe("Call");
    expect(scrubLabel("Call (555) 123-4567 today")).toBe("Call today");
  });
  it("removes digit runs of 6 or more but keeps short numbers", () => {
    expect(scrubLabel("Order 12345678")).toBe("Order");
    expect(scrubLabel("Add 2 items")).toBe("Add 2 items");
    expect(scrubLabel("Total 12.50")).toBe("Total 12.50");
  });
  it("is undefined when nothing is left, and caps at 80 chars", () => {
    expect(scrubLabel("a@b.co")).toBeUndefined();
    expect(scrubLabel("")).toBeUndefined();
    expect(scrubLabel("x".repeat(200))).toHaveLength(80);
  });
});

describe("safePath", () => {
  it("drops query and hash and origin", () => expect(safePath("https://x.com/p/rose?utm_source=a#top")).toBe("/p/rose"));
  it("masks token-bearing segments", () => {
    expect(safePath("/t/abcDEF123")).toBe("/t/:id");
    expect(safePath("/confirm/secret")).toBe("/confirm/:id");
    expect(safePath("/orders/6f1c9d0a-1111-2222-3333-444455556666/report")).toBe("/orders/:id/report");
  });
  it("masks recipient ids and non-http schemes", () => {
    expect(safePath("/account/recipients/6f1c9d0a-1111-2222-3333-444455556666/edit")).toBe("/account/recipients/:id/edit");
    expect(safePath("mailto:ali@example.com")).toBe("/:external");
    expect(safePath("tel:+46701234567")).toBe("/:external");
  });
  it("keeps catalogue slugs and the root", () => {
    expect(safePath("/p/red-roses")).toBe("/p/red-roses");
    expect(safePath("")).toBe("/");
  });
});
