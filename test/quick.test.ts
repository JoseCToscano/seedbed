import { describe, it, expect } from "vitest";
import { marketScenario, walletsScenario } from "../src/quick.js";

describe("marketScenario", () => {
  it("builds a valid EURC/USDC scenario at 1.08 with 10k depth", () => {
    const s = marketScenario({ base: "EURC", quote: "USDC", mid: 1.08, depth: 10000, amm: true, soroswap: true });
    expect(s.name).toBe("eurc-usdc");
    expect(Object.keys(s.assets)).toEqual(["EURC", "USDC"]);
    expect(s.books[0]).toMatchObject({ pair: "EURC/USDC", mid: 1.08, depth: 10000 });
    expect(s.amm[0].amounts).toEqual([1000, 1080]);
    expect(s.soroswap).toHaveLength(1);
  });
  it("does not issue XLM", () => {
    const s = marketScenario({ base: "XLM", quote: "USDC", mid: 0.12, depth: 5000 });
    expect(Object.keys(s.assets)).toEqual(["USDC"]);
  });
  it("rejects invalid asset codes", () => {
    expect(() => marketScenario({ base: "TOO-LONG-CODE!", quote: "USDC", mid: 1, depth: 1 })).toThrow();
  });
});

describe("walletsScenario", () => {
  it("funds payer and payee with the asset", () => {
    const s = walletsScenario({ asset: "USDC", wallets: { payer: 100, payee: 0 } });
    expect(s.accounts).toEqual(["issuer", "payer", "payee"]);
    expect(s.assets.USDC.distribute).toEqual({ payer: 100, payee: 0 });
  });
});
