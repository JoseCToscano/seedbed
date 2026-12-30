import { describe, it, expect } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { plan, resolve, describeAction } from "../src/planner.js";
import { parseScenario } from "../src/scenario.js";
import type { ChainState } from "../src/types.js";

const yaml = `
version: 1
name: t
accounts: [issuer, maker, taker]
assets:
  USDC: { issuer: issuer, sac: true, distribute: { taker: 500 } }
  EURC: { issuer: issuer }
books:
  - { pair: EURC/USDC, maker: maker, mid: 2, spread_bps: 100, levels: 2, step_bps: 100, depth: 10 }
amm:
  - { pair: XLM/USDC, provider: maker, amounts: [100, 20] }
`;
const sc = parseScenario(yaml);
const keys: Record<string, string> = Object.fromEntries(sc.accounts.map((a) => [a, Keypair.random().publicKey()]));
const r = resolve(sc, (a) => keys[a]);
const USDC = r.assets.USDC, EURC = r.assets.EURC;
const empty: ChainState = { accounts: {}, sacs: {}, soroswap: {} };

describe("plan on an empty chain", () => {
  const p = plan(sc, r, empty);
  const kinds = p.actions.map((a) => a.kind);

  it("funds every account first", () => {
    expect(kinds.slice(0, 3)).toEqual(["fund", "fund", "fund"]);
  });

  it("trusts and mints what books, pools and distribute need, never for the issuer", () => {
    const mints = p.actions.filter((a) => a.kind === "mint");
    // maker: asks need 10 EURC; bids need 5*1.99 + 5*1.97 = 19.8 USDC; amm needs 20 USDC
    expect(mints).toContainEqual({ kind: "mint", asset: EURC, to: keys.maker, amount: "10.0000000" });
    const usdc = mints.find((m) => m.kind === "mint" && m.asset === USDC && m.to === keys.maker)!;
    expect(Number((usdc as any).amount)).toBeGreaterThanOrEqual(39.8);
    expect(Number((usdc as any).amount)).toBeLessThan(39.801);
    expect(mints).toContainEqual({ kind: "mint", asset: USDC, to: keys.taker, amount: "500.0000000" });
    expect(p.actions.some((a) => "account" in a && a.account === keys.issuer && a.kind === "trust")).toBe(false);
  });

  it("deploys the SAC only where asked", () => {
    expect(p.actions.filter((a) => a.kind === "deploySac")).toEqual([{ kind: "deploySac", asset: USDC }]);
  });

  it("creates 4 offers and one AMM deposit with a pool-share trustline", () => {
    expect(kinds.filter((k) => k === "createOffer")).toHaveLength(4);
    const amm = p.actions.find((a) => a.kind === "ammDeposit");
    expect(amm).toMatchObject({ account: keys.maker, assets: ["native", USDC], amounts: ["100.0000000", "20.0000000"], trustShare: true });
  });

  it("orders trust before mint before offers", () => {
    const i = (k: string) => kinds.indexOf(k as any);
    expect(i("trust")).toBeLessThan(i("mint"));
    expect(i("mint")).toBeLessThan(i("createOffer"));
  });

  it("describes every action in one line", () => {
    for (const a of p.actions) expect(describeAction(a, r)).toMatch(/^[+~-] /);
  });
});

/** Build the chain state that a successful apply of `p` would produce. */
function applied(): ChainState {
  const p = plan(sc, r, empty);
  const s: ChainState = { accounts: {}, sacs: {}, soroswap: {} };
  for (const k of Object.values(keys)) s.accounts[k] = { balances: { native: "9000.0000000" }, offers: [] };
  let id = 1;
  for (const a of p.actions) {
    if (a.kind === "trust") s.accounts[a.account]!.balances[a.asset] = "0.0000000";
    if (a.kind === "mint") s.accounts[a.to]!.balances[a.asset] = a.amount;
    if (a.kind === "deploySac") s.sacs[a.asset] = true;
    if (a.kind === "ammDeposit") {
      const b = s.accounts[a.account]!.balances;
      b[`pool:${a.poolId}`] = "44.7213595";
      b[a.assets[1]] = (Number(b[a.assets[1]]) - Number(a.amounts[1])).toFixed(7);
    }
    if (a.kind === "createOffer") {
      const p = Number(a.price), amt = Number(a.amount);
      // Horizon reports bids as sell offers of the quote asset
      s.accounts[a.account]!.offers.push(a.side === "ask"
        ? { id: String(id++), selling: a.base, buying: a.quote, amount: a.amount, price_n: Math.round(p * 1e7), price_d: 1e7 }
        : { id: String(id++), selling: a.quote, buying: a.base, amount: (amt * p).toFixed(7), price_n: 1e7, price_d: Math.round(p * 1e7) });
    }
  }
  return s;
}

describe("idempotency", () => {
  it("plans nothing after a successful apply", () => {
    expect(plan(sc, r, applied()).actions).toEqual([]);
  });

  it("refills a book offer that was partly taken and tops up the maker", () => {
    const s = applied();
    const m = s.accounts[keys.maker]!;
    const ask = m.offers.find((o) => o.selling === EURC)!;
    ask.amount = "2.0000000"; // 3 EURC of 5 bought by a taker
    m.balances[EURC] = "7.0000000";
    const acts = plan(sc, r, s).actions;
    expect(acts).toContainEqual({ kind: "mint", asset: EURC, to: keys.maker, amount: "3.0000000" });
    expect(acts.filter((a) => a.kind === "cancelOffer")).toHaveLength(1);
    expect(acts.filter((a) => a.kind === "createOffer")).toHaveLength(1);
  });

  it("re-funds everything after a testnet reset (accounts gone)", () => {
    expect(plan(sc, r, empty).actions.length).toBeGreaterThan(0);
  });
});

describe("soroswap", () => {
  const sc2 = parseScenario(yaml + `soroswap:\n  - { pair: USDC/XLM, provider: maker, amounts: [10, 50] }\n`);
  it("adds liquidity when no pair exists and mints the token side", () => {
    const acts = plan(sc2, r, empty).actions;
    expect(acts.at(-1)).toMatchObject({ kind: "soroswapAdd", assets: [USDC, "native"], amounts: ["10.0000000", "50.0000000"] });
    expect(acts.find((a) => a.kind === "mint" && a.asset === USDC && a.to === keys.maker)).toMatchObject({ amount: expect.stringMatching(/^49\.80/) });
  });
  it("skips when the pair has reserves", () => {
    const s = applied();
    s.soroswap[`${USDC}|native`] = { address: "CPAIR", reserves: ["1", "1"] };
    expect(plan(sc2, r, s).actions.filter((a) => a.kind === "soroswapAdd")).toEqual([]);
  });
});

describe("scenario validation", () => {
  it("rejects unknown accounts and assets", () => {
    expect(() => parseScenario(yaml.replace("maker: maker", "maker: nobody"))).toThrow(/unknown account "nobody"/);
    expect(() => parseScenario(yaml.replace("EURC/USDC", "GBP/USDC"))).toThrow(/unknown asset "GBP"/);
  });
  it("requires sac for soroswap assets", () => {
    expect(() => parseScenario(yaml + `soroswap:\n  - { pair: EURC/USDC, provider: maker, amounts: [1, 1] }\n`)).toThrow(/sac: true on EURC/);
  });
});

describe("rent / TTL keep-alive", () => {
  it("extends contract instances that run below keep_alive_days and restores archived ones", () => {
    const s = applied();
    s.ttl = { CLOW: 7 * 17_280, CFINE: 60 * 17_280, CGONE: -5 };
    const ttl = plan(sc, r, s).actions.filter((a) => a.kind === "extendTtl");
    expect(ttl).toEqual([
      { kind: "extendTtl", contracts: ["CGONE"], restore: true, ledgers: 60 * 17_280 },
      { kind: "extendTtl", contracts: ["CLOW"], restore: false, ledgers: 60 * 17_280 },
    ]);
  });
  it("is a no-op once extended", () => {
    const s = applied();
    s.ttl = { CLOW: 60 * 17_280 };
    expect(plan(sc, r, s).actions).toEqual([]);
  });
});
