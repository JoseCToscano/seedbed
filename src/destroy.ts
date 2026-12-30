import type { Scenario } from "./scenario.js";
import type { Action, ChainState, Resolved } from "./types.js";
import { toStroops } from "./amount.js";
import { poolIdFor } from "./planner.js";

/**
 * Pure: the next round of teardown actions. Round 1 cancels offers and withdraws AMM shares (which changes balances);
 * call again after it lands to return assets to the issuer, drop trustlines and merge accounts into the first account.
 * Contracts (SACs, Soroswap pairs) cannot be deleted; they are left to expire.
 */
export function destroyActions(s: Scenario, r: Resolved, chain: ChainState): Action[] {
  const into = r.accounts[s.accounts[0]];
  const live = s.accounts.map((n) => r.accounts[n]).filter((a) => chain.accounts[a]);
  const round1: Action[] = [];
  for (const a of live) {
    const acct = chain.accounts[a]!;
    for (const o of acct.offers) round1.push({ kind: "cancelOffer", account: a, offer: o });
    for (const [k, v] of Object.entries(acct.balances)) if (k.startsWith("pool:") && toStroops(v) > 0n) round1.push({ kind: "ammWithdraw", account: a, poolId: k.slice(5), shares: v });
  }
  if (round1.length) return round1;

  const pools = Object.fromEntries(s.amm.map((p) => { const ks = p.pair.split("/").map((c) => r.assets[c]) as [string, string]; return [`pool:${poolIdFor(...ks).id}`, ks]; }));
  const burns: Action[] = [], untrust: Action[] = [], merges: Action[] = [];
  for (const a of live) {
    const acct = chain.accounts[a]!;
    for (const [k, v] of Object.entries(acct.balances)) {
      if (k === "native") continue;
      // shortcut: assumes every held asset can be sent back to its issuer; foreign assets with a missing issuer will fail the tx
      if (!k.startsWith("pool:") && toStroops(v) > 0n) burns.push({ kind: "burn", account: a, asset: k, amount: v });
      untrust.push(k.startsWith("pool:") && pools[k] ? { kind: "untrust", account: a, asset: k, pool: pools[k] } : { kind: "untrust", account: a, asset: k });
    }
    if (a !== into) merges.push({ kind: "merge", account: a, into });
  }
  // pool-share trustlines must go before the asset trustlines they depend on
  untrust.sort((x, y) => Number((y as any).asset.startsWith("pool:")) - Number((x as any).asset.startsWith("pool:")));
  return [...burns, ...untrust, ...merges];
}
