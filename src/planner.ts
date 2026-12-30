import { Asset, LiquidityPoolAsset, LiquidityPoolFeeV18, getLiquidityPoolId } from "@stellar/stellar-sdk";
import type { Scenario } from "./scenario.js";
import type { Action, AssetKey, ChainOffer, ChainState, Plan, Resolved } from "./types.js";
import { bookOffers } from "./book.js";
import { fromStroops, toStroops } from "./amount.js";
import { planBlend } from "./blend-plan.js";

export function resolve(s: Scenario, addressOf: (account: string) => string): Resolved {
  const accounts = Object.fromEntries(s.accounts.map((a) => [a, addressOf(a)]));
  const assets: Record<string, AssetKey> = { XLM: "native" };
  for (const [code, a] of Object.entries(s.assets)) assets[code] = `${code}:${accounts[a.issuer]}`;
  return { accounts, assets };
}

export function toAsset(k: AssetKey): Asset {
  if (k === "native") return Asset.native();
  const [code, issuer] = k.split(":");
  return new Asset(code, issuer);
}

export function poolIdFor(a: AssetKey, b: AssetKey): { id: string; ordered: boolean } {
  const [x, y] = [toAsset(a), toAsset(b)];
  const ordered = Asset.compare(x, y) < 0;
  const lp = new LiquidityPoolAsset(ordered ? x : y, ordered ? y : x, LiquidityPoolFeeV18);
  return { id: Buffer.from(getLiquidityPoolId("constant_product", lp.getLiquidityPoolParameters())).toString("hex"), ordered };
}

export const LEDGERS_PER_DAY = 17_280; // 5 s ledgers

const close = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol * Math.max(Math.abs(a), Math.abs(b), 1e-12);

/** Normalise a chain offer into a book side, or null if it belongs to another pair. */
export function asBookOffer(o: ChainOffer, base: AssetKey, quote: AssetKey): { side: "ask" | "bid"; price: number; amount: number } | null {
  if (o.selling === base && o.buying === quote) return { side: "ask", price: o.price_n / o.price_d, amount: Number(o.amount) };
  if (o.selling === quote && o.buying === base) return { side: "bid", price: o.price_d / o.price_n, amount: (Number(o.amount) * o.price_n) / o.price_d };
  return null;
}

/** Pure: desired scenario + observed chain state -> ordered actions. */
export function plan(s: Scenario, r: Resolved, chain: ChainState): Plan {
  const warnings: string[] = [];
  const fund: Action[] = [], trust: Action[] = [], mint: Action[] = [], sac: Action[] = [], amm: Action[] = [], cancel: Action[] = [], create: Action[] = [], soro: Action[] = [];
  const acct = (name: string) => chain.accounts[r.accounts[name]];
  const bal = (name: string, k: AssetKey) => acct(name)?.balances[k];
  const issuerOf = (k: AssetKey) => (k === "native" ? undefined : k.split(":")[1]);

  for (const name of s.accounts) if (!acct(name)) fund.push({ kind: "fund", account: r.accounts[name] });

  // required free balance per holder/asset, in stroops
  const need = new Map<string, bigint>();
  const add = (holder: string, k: AssetKey, v: bigint) => { const key = `${holder}\u0000${k}`; need.set(key, (need.get(key) ?? 0n) + v); };
  for (const [code, a] of Object.entries(s.assets)) for (const [h, v] of Object.entries(a.distribute)) add(h, r.assets[code], toStroops(v));

  for (const b of s.books) {
    const [base, quote] = b.pair.split("/").map((c) => r.assets[c]);
    const desired = bookOffers(b);
    for (const o of desired) {
      if (o.side === "ask") add(b.maker, base, toStroops(o.amount));
      // core rounds buy-offer liabilities up and prices are stored as fractions: keep 1 ppm + 10 stroops of headroom per level
      else add(b.maker, quote, toStroops((Number(o.amount) * Number(o.price) * 1.000001).toFixed(7)) + 10n);
    }
    const existing = (acct(b.maker)?.offers ?? []).map((o) => ({ o, n: asBookOffer(o, base, quote) })).filter((x) => x.n);
    const used = new Set<string>();
    for (const d of desired) {
      const m = existing.find((e) => !used.has(e.o.id) && e.n!.side === d.side && close(e.n!.price, Number(d.price), 1e-6) && close(e.n!.amount, Number(d.amount), 1e-5));
      if (m) used.add(m.o.id);
      else create.push({ kind: "createOffer", account: r.accounts[b.maker], side: d.side, base, quote, price: d.price, amount: d.amount });
    }
    for (const e of existing) if (!used.has(e.o.id)) cancel.push({ kind: "cancelOffer", account: r.accounts[b.maker], offer: e.o });
  }

  for (const p of s.amm) {
    const assets = p.pair.split("/").map((c) => r.assets[c]) as [AssetKey, AssetKey];
    const { id } = poolIdFor(...assets);
    const shares = bal(p.provider, `pool:${id}`);
    if (shares !== undefined && toStroops(shares) > 0n) continue;
    const amounts = p.amounts.map((v) => fromStroops(toStroops(v))) as [string, string];
    assets.forEach((k, i) => add(p.provider, k, toStroops(amounts[i])));
    amm.push({ kind: "ammDeposit", account: r.accounts[p.provider], assets, amounts, poolId: id, trustShare: shares === undefined });
  }

  for (const p of s.soroswap) {
    const assets = p.pair.split("/").map((c) => r.assets[c]) as [AssetKey, AssetKey];
    const pairKey = assets.join("|");
    const pair = chain.soroswap[pairKey];
    if (pair && pair.reserves.every((x) => BigInt(x) > 0n)) continue;
    const amounts = p.amounts.map((v) => fromStroops(toStroops(v))) as [string, string];
    assets.forEach((k, i) => add(p.provider, k, toStroops(amounts[i])));
    soro.push({ kind: "soroswapAdd", account: r.accounts[p.provider], assets, amounts, pairKey });
  }

  const blend = planBlend(s, r, chain.blend, add);

  for (const [key, v] of need) {
    const [holder, k] = key.split("\u0000");
    const addr = r.accounts[holder];
    const have = bal(holder, k);
    if (k === "native") {
      if (v > toStroops("9000")) warnings.push(`${holder} needs ${fromStroops(v)} XLM; friendbot gives 10000 per account, keep it under 9000`);
      continue;
    }
    if (issuerOf(k) === addr) continue; // issuers hold unlimited amounts of their own asset
    if (have === undefined) trust.push({ kind: "trust", account: addr, asset: k });
    const cur = have === undefined ? 0n : toStroops(have);
    if (cur < v) mint.push({ kind: "mint", asset: k, to: addr, amount: fromStroops(v - cur) });
  }
  // explicit distribute entries with 0 still get a trustline (handled above since add() ran with 0n)

  for (const [code, a] of Object.entries(s.assets)) if (a.sac && !chain.sacs[r.assets[code]]) sac.push({ kind: "deploySac", asset: r.assets[code] });

  // Rent: contract instances start with ~7 days of TTL on testnet. Extend the ones that exist and run low.
  const ttl: Action[] = [];
  const minLedgers = s.keep_alive_days * LEDGERS_PER_DAY;
  const low = Object.entries(chain.ttl ?? {}).filter(([, left]) => left < minLedgers);
  const archived = low.filter(([, left]) => left <= 0).map(([c]) => c);
  const lowLive = low.filter(([, left]) => left > 0).map(([c]) => c);
  if (archived.length) ttl.push({ kind: "extendTtl", contracts: archived, restore: true, ledgers: 2 * minLedgers });
  if (lowLive.length) ttl.push({ kind: "extendTtl", contracts: lowLive, restore: false, ledgers: 2 * minLedgers });

  return { actions: [...fund, ...trust, ...mint, ...sac, ...amm, ...cancel, ...create, ...soro, ...blend, ...ttl], warnings };
}

const short = (k: AssetKey) => (k === "native" ? "XLM" : k.split(":")[0]);

export function describeAction(a: Action, r: Resolved): string {
  const name = Object.fromEntries(Object.entries(r.accounts).map(([n, addr]) => [addr, n]));
  const who = (addr: string) => `${name[addr] ?? addr.slice(0, 6)}`;
  switch (a.kind) {
    case "fund": return `+ fund ${who(a.account)} (${a.account}) via friendbot`;
    case "trust": return `+ trustline ${who(a.account)} -> ${short(a.asset)}`;
    case "mint": return `+ mint ${a.amount} ${short(a.asset)} to ${who(a.to)}`;
    case "deploySac": return `+ deploy SAC for ${short(a.asset)}`;
    case "ammDeposit": return `+ AMM ${short(a.assets[0])}/${short(a.assets[1])} deposit ${a.amounts[0]} + ${a.amounts[1]} by ${who(a.account)} (pool ${a.poolId.slice(0, 8)}…)`;
    case "cancelOffer": return `- offer ${a.offer.id} by ${who(a.account)} (${a.offer.amount} ${short(a.offer.selling)} -> ${short(a.offer.buying)})`;
    case "createOffer": return `+ ${a.side} ${a.amount} ${short(a.base)} @ ${a.price} ${short(a.quote)} by ${who(a.account)}`;
    case "extendTtl": return `~ ${a.restore ? "restore + " : ""}extend TTL of ${a.contracts.length} contract instance(s) to ${Math.round(a.ledgers / LEDGERS_PER_DAY)} days (${a.contracts.map((c) => c.slice(0, 6) + "…").join(", ")})`;
    case "blendStack": return `+ Blend stack: comet BLND/USDC 80/20 (${a.blnd} BLND + ${a.usdc} USDC), emitter, backstop, pool factory`;
    case "blendOracle": return `~ Blend mock oracle prices: ${Object.entries(a.prices).map(([k, p]) => `${a.label[k]}=$${Number(p)}`).join(", ")}`;
    case "blendPool": return `+ Blend pool ${a.name}: ${[a.reserves.length ? `reserves ${a.reserves.map((x) => `${x.code} (${x.preset})`).join(", ")}` : "", a.deposit ? "backstop deposit" : "", a.activate ? "activate" : ""].filter(Boolean).join(", ")}`;
    case "blendPosition": return `+ Blend ${a.pool}: ${who(a.account)} ${a.requests.map((q) => `${q.type === "supplyCollateral" ? "collateral" : q.type} ${q.amount} ${q.code}`).join(", ")}`;
    case "ammWithdraw": return `- AMM withdraw ${a.shares} shares by ${who(a.account)} (pool ${a.poolId.slice(0, 8)}…)`;
    case "burn": return `- return ${a.amount} ${short(a.asset)} from ${who(a.account)} to issuer`;
    case "untrust": return `- trustline ${who(a.account)} -> ${a.asset.startsWith("pool:") ? "pool share" : short(a.asset)}`;
    case "merge": return `- merge ${who(a.account)} into ${who(a.into)}`;
    case "soroswapAdd": return `+ Soroswap ${short(a.assets[0])}/${short(a.assets[1])} add_liquidity ${a.amounts[0]} + ${a.amounts[1]} by ${who(a.account)}`;
  }
}
