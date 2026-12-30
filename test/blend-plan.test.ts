import { describe, it, expect } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { plan, resolve } from "../src/planner.js";
import { parseScenario } from "../src/scenario.js";
import { blendAddresses, poolIdFor, contractIdFor } from "../src/blend.js";
import { sacAddress } from "../src/chain.js";
import type { BlendState, ChainState } from "../src/types.js";
import { createHash } from "node:crypto";

const yaml = `
version: 1
name: lend
accounts: [issuer, lender, borrower]
assets:
  USDC: { issuer: issuer, sac: true }
blend:
  prices: { USDC: 1, XLM: 0.1 }
  pools:
    - name: main
      reserves: [{ asset: USDC }, { asset: XLM, preset: volatile }]
      positions:
        - { account: lender, supply: { USDC: 10000 } }
        - { account: borrower, collateral: { XLM: 5000 }, borrow: { USDC: 100 } }
`;
const sc = parseScenario(yaml);
const keys: Record<string, string> = Object.fromEntries(sc.accounts.map((a) => [a, Keypair.random().publicKey()]));
const saltOf = (p: string) => createHash("sha256").update(p).digest();
const r = { ...resolve(sc, (a) => keys[a]), blend: blendAddresses(keys.issuer, saltOf, ["main"]) };
const funded = (): ChainState => ({ sacs: {}, soroswap: {}, accounts: Object.fromEntries(Object.values(keys).map((k) => [k, { balances: { native: "10000.0000000" }, offers: [] }])) });

describe("blend scenario", () => {
  it("auto-declares a BLND look-alike issued by the blend admin", () => {
    expect(sc.assets.BLND).toEqual({ issuer: "issuer", sac: true, distribute: {} });
  });
  it("requires prices and sac-enabled reserves", () => {
    expect(() => parseScenario(yaml.replace("XLM: 0.1", "EUR: 1"))).toThrow(/no price for XLM/);
    expect(() => parseScenario(yaml.replace("USDC: { issuer: issuer, sac: true }", "USDC: { issuer: issuer }"))).toThrow(/sac: true on USDC/);
  });
  it("rejects borrowing more than 95% of what is supplied", () => {
    expect(() => parseScenario(yaml.replace("borrow: { USDC: 100 }", "borrow: { USDC: 9600 }"))).toThrow(/needs at least 10106 supplied/);
  });
});

describe("planBlend", () => {
  it("on an empty chain: stack, oracle, pool, then two positions; lender gets USDC, borrower a USDC trustline", () => {
    const acts = plan(sc, r, funded()).actions;
    const blend = acts.filter((a) => a.kind.startsWith("blend"));
    expect(blend.map((a) => a.kind)).toEqual(["blendStack", "blendOracle", "blendPool", "blendPosition", "blendPosition"]);
    expect(blend[2]).toMatchObject({ name: "main", deposit: true, activate: true, reserves: [{ code: "USDC", preset: "stable" }, { code: "XLM", preset: "volatile" }] });
    expect(acts).toContainEqual({ kind: "mint", asset: r.assets.USDC, to: keys.lender, amount: "10000.0000000" });
    expect(acts).toContainEqual({ kind: "trust", account: keys.borrower, asset: r.assets.USDC });
    expect(acts.some((a) => a.kind === "mint" && a.to === keys.issuer)).toBe(false); // admin issues BLND and USDC itself
  });

  it("plans nothing once everything is live and prices are fresh", () => {
    const usdc = sacAddress(r.assets.USDC), xlm = sacAddress("native");
    const st: BlendState = {
      stackReady: true, oracleReady: true, now: 1_000_000,
      prices: { [usdc]: { price: "1.0000000", ts: 999_000 }, [xlm]: { price: "0.1000000", ts: 999_000 } },
      pools: { main: { exists: true, status: 0, reserves: [usdc, xlm], backstopShares: "100", positions: { [keys.lender]: true, [keys.borrower]: true } } },
    };
    const c = funded();
    c.accounts[keys.lender]!.balances[r.assets.USDC] = "0.0000000";
    c.accounts[keys.borrower]!.balances[r.assets.USDC] = "100.0000000";
    c.sacs = { [r.assets.USDC]: true, [r.assets.BLND]: true };
    expect(plan(sc, r, { ...c, blend: st }).actions).toEqual([]);
    // stale prices (older than 12 h) are refreshed
    expect(plan(sc, r, { ...c, blend: { ...st, now: 999_000 + 13 * 3600 } }).actions.map((a) => a.kind)).toEqual(["blendOracle"]);
  });
});

describe("blend addresses", () => {
  it("are deterministic and derive the pool from the factory with keccak(salt || admin)", () => {
    const a = blendAddresses(keys.issuer, saltOf, ["main"]);
    expect(blendAddresses(keys.issuer, saltOf, ["main"])).toEqual(a);
    expect(a.comet).toBe(contractIdFor(keys.issuer, saltOf("comet")));
    expect(a.pools.main).toBe(poolIdFor(a.factory, keys.issuer, saltOf("pool:main")));
    expect(new Set([a.comet, a.emitter, a.backstop, a.factory, a.oracle, a.pools.main]).size).toBe(6);
  });
});
