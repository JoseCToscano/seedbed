import { describe, it, expect } from "vitest";
import { bookOffers } from "../src/book.js";

describe("bookOffers", () => {
  const base = { mid: 1.08, spread_bps: 20, levels: 3, step_bps: 10, depth: 300, shape: "flat" as const };

  it("places symmetric levels around mid with half the spread on each side", () => {
    const o = bookOffers(base);
    expect(o.filter((x) => x.side === "ask").map((x) => x.price)).toEqual(["1.0810800", "1.0821600", "1.0832400"]);
    expect(o.filter((x) => x.side === "bid").map((x) => x.price)).toEqual(["1.0789200", "1.0778400", "1.0767600"]);
  });

  it("splits depth evenly per side for flat shape", () => {
    const o = bookOffers(base);
    expect(o.every((x) => x.amount === "100.0000000")).toBe(true);
    expect(o).toHaveLength(6);
  });

  it("grows size away from mid for linear shape and keeps the side total", () => {
    const o = bookOffers({ ...base, shape: "linear" }).filter((x) => x.side === "ask");
    expect(o.map((x) => x.amount)).toEqual(["50.0000000", "100.0000000", "150.0000000"]);
  });

  it("rejects curves whose bids would reach zero", () => {
    expect(() => bookOffers({ ...base, step_bps: 5000 })).toThrow(/non-positive/);
  });

  it("rejects zero spread, which would make the maker cross itself", () => {
    expect(() => bookOffers({ ...base, spread_bps: 0 })).toThrow(/spread/);
  });
});
