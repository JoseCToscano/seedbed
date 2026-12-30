import type { Scenario } from "./scenario.js";
import type { Action, AssetKey, BlendState, Resolved } from "./types.js";
import { fromStroops, toStroops } from "./amount.js";
import { sacAddress } from "./chain.js";

const STALE_SECONDS = 12 * 3600; // Blend rejects oracle prices older than 24 h

/** Pure: Blend actions for the scenario, plus balances the accounts need for them (via `need`). */
export function planBlend(s: Scenario, r: Resolved, b: BlendState | undefined, need: (holder: string, k: AssetKey, v: bigint) => void): Action[] {
  if (!s.blend || !r.blend) return [];
  const st: BlendState = b ?? { stackReady: false, oracleReady: false, prices: {}, pools: {}, now: 0 };
  const adminName = s.blend.admin ?? s.accounts[0];
  const admin = r.accounts[adminName];
  const sac = (code: string) => sacAddress(r.assets[code]);
  const out: Action[] = [];

  if (!st.stackReady) {
    const blnd = fromStroops(toStroops(s.blend.backstop.blnd)), usdc = fromStroops(toStroops(s.blend.backstop.usdc));
    need(adminName, r.assets.BLND, toStroops(blnd));
    need(adminName, r.assets.USDC, toStroops(usdc));
    out.push({ kind: "blendStack", admin, blnd, usdc });
  }

  const prices = Object.fromEntries(Object.entries(s.blend.prices).map(([c, p]) => [sac(c), fromStroops(toStroops(p))]));
  const label = Object.fromEntries(Object.keys(s.blend.prices).map((c) => [sac(c), c]));
  const stale = Object.entries(prices).some(([a, p]) => !st.prices[a] || st.prices[a].price !== p || st.now - st.prices[a].ts > STALE_SECONDS);
  if (!st.oracleReady || stale) out.push({ kind: "blendOracle", admin, prices, label });

  for (const p of s.blend.pools) {
    const ps = st.pools[p.name] ?? { exists: false, status: null, reserves: [], backstopShares: "0", positions: {} };
    const reserves = p.reserves.filter((x) => !ps.reserves.includes(sac(x.asset))).map((x) => ({ asset: sac(x.asset), preset: x.preset, code: x.asset }));
    const deposit = BigInt(ps.backstopShares) === 0n;
    const activate = ps.status !== 0 && ps.status !== 1;
    if (!ps.exists || reserves.length || deposit || activate) out.push({ kind: "blendPool", admin, name: p.name, reserves, deposit, activate });
    for (const pos of p.positions) {
      const who = r.accounts[pos.account];
      if (ps.positions[who]) continue;
      const requests: Extract<Action, { kind: "blendPosition" }>["requests"] = [];
      const reqs = [["supply", pos.supply], ["supplyCollateral", pos.collateral], ["borrow", pos.borrow]] as const;
      for (const [type, m] of reqs) for (const [c, v] of Object.entries(m)) {
        const amount = fromStroops(toStroops(v));
        requests.push({ type, asset: sac(c), code: c, amount });
        need(pos.account, r.assets[c], type === "borrow" ? 0n : toStroops(amount)); // borrow only needs a trustline
      }
      if (requests.length) out.push({ kind: "blendPosition", pool: p.name, account: who, requests });
    }
  }
  return out;
}
