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

import { lendingScenario } from "../src/quick.js";
describe("lendingScenario", () => {
  it("builds an active-pool scenario with XLM collateral", () => {
    const s = lendingScenario({ debt: "USDC", collateral: "XLM", prices: { USDC: 1, XLM: 0.12 }, supply: 5000, collateral_amount: 5000, borrow: 200 });
    expect(Object.keys(s.assets).sort()).toEqual(["BLND", "USDC"]);
    expect(s.blend!.pools[0].reserves.map((r) => r.preset)).toEqual(["stable", "volatile"]);
  });
  it("rejects a missing collateral price and over-borrowing", () => {
    expect(() => lendingScenario({ debt: "USDC", collateral: "BTC", prices: {}, supply: 1, collateral_amount: 1, borrow: 0 })).toThrow();
    expect(() => lendingScenario({ debt: "USDC", collateral: "XLM", prices: { XLM: 0.1 }, supply: 100, collateral_amount: 5000, borrow: 99 })).toThrow(/max utilization/);
  });
});

import { readFileSync } from "node:fs";
import { scenarioJsonSchema } from "../src/scenario.js";
describe("JSON schema", () => {
  it("is up to date (run: pnpm tsx scripts/gen-schema.ts)", () => {
    expect(JSON.parse(readFileSync("schema/seedbed.schema.json", "utf8"))).toEqual(JSON.parse(JSON.stringify(scenarioJsonSchema())));
  });
});
