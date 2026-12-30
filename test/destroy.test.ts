import { describe, it, expect } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { destroyActions } from "../src/destroy.js";
import { parseScenario } from "../src/scenario.js";
import { resolve } from "../src/planner.js";
import type { ChainState } from "../src/types.js";

const sc = parseScenario(`version: 1\nname: d\naccounts: [issuer, maker]\nassets:\n  USDC: { issuer: issuer }\n`);
const keys: Record<string, string> = { issuer: Keypair.random().publicKey(), maker: Keypair.random().publicKey() };
const r = resolve(sc, (a) => keys[a]);
const U = r.assets.USDC;

describe("destroyActions", () => {
  it("first cancels offers and withdraws pool shares", () => {
    const s: ChainState = { sacs: {}, soroswap: {}, accounts: {
      [keys.issuer]: { balances: { native: "1" }, offers: [] },
      [keys.maker]: { balances: { native: "1", [U]: "5.0000000", "pool:ab": "3.0000000" }, offers: [{ id: "9", selling: U, buying: "native", amount: "1", price_n: 1, price_d: 1 }] },
    } };
    expect(destroyActions(sc, r, s).map((a) => a.kind)).toEqual(["cancelOffer", "ammWithdraw"]);
  });

  it("then burns, drops pool-share trustlines before asset trustlines, and merges into the first account", () => {
    const s: ChainState = { sacs: {}, soroswap: {}, accounts: {
      [keys.issuer]: { balances: { native: "1" }, offers: [] },
      [keys.maker]: { balances: { native: "1", [U]: "5.0000000", "pool:ab": "0.0000000" }, offers: [] },
    } };
    expect(destroyActions(sc, r, s)).toEqual([
      { kind: "burn", account: keys.maker, asset: U, amount: "5.0000000" },
      { kind: "untrust", account: keys.maker, asset: "pool:ab" },
      { kind: "untrust", account: keys.maker, asset: U },
      { kind: "merge", account: keys.maker, into: keys.issuer },
    ]);
  });

  it("is empty when everything is gone", () => {
    expect(destroyActions(sc, r, { sacs: {}, soroswap: {}, accounts: {} })).toEqual([]);
  });
});
