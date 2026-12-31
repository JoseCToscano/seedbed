import { Account, Asset, Contract, Keypair, Networks, Address, scValToNative, xdr, rpc } from "@stellar/stellar-sdk";
import type { Scenario } from "./scenario.js";
import type { AssetKey, BlendState, ChainAccount, ChainState, Resolved } from "./types.js";
import { horizon, soroban, retry, builder, sleep, TESTNET } from "./net.js";
import { toAsset } from "./planner.js";

export const SOROSWAP_TESTNET = {
  factory: "CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY",
  router: "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD",
};

export const sacAddress = (k: AssetKey) => toAsset(k).contractId(TESTNET.passphrase);

const keyOf = (b: { asset_type: string; asset_code?: string; asset_issuer?: string; liquidity_pool_id?: string }): AssetKey =>
  b.asset_type === "native" ? "native" : b.asset_type === "liquidity_pool_shares" ? `pool:${b.liquidity_pool_id}` : `${b.asset_code}:${b.asset_issuer}`;

export async function readAccount(addr: string): Promise<ChainAccount | undefined> {
  let acct: any;
  try {
    acct = await retry(() => horizon.loadAccount(addr), "loadAccount");
  } catch (e: any) {
    if (e?.response?.status === 404 || e?.name === "NotFoundError") return undefined;
    throw e;
  }
  const balances: Record<AssetKey, string> = {};
  for (const b of acct.balances) balances[keyOf(b)] = b.balance;
  const records: any[] = [];
  let page = await retry(() => horizon.offers().forAccount(addr).limit(200).call(), "offers");
  while (page.records.length) {
    records.push(...page.records);
    if (page.records.length < 200) break;
    const p = page;
    page = await retry(() => p.next(), "offers next");
  }
  const offers = records.map((o: any) => ({ id: String(o.id), selling: keyOf(o.selling), buying: keyOf(o.buying), amount: o.amount, price_n: o.price_r.n, price_d: o.price_r.d }));
  return { balances, offers };
}

async function sacDeployed(k: AssetKey): Promise<boolean> {
  try {
    await retry(() => soroban.getContractData(sacAddress(k), xdr.ScVal.scvLedgerKeyContractInstance(), rpc.Durability.Persistent), "getContractData");
    return true;
  } catch (e: any) {
    if (/not found|404|no ledger entry/i.test(String(e?.message ?? e))) return false;
    throw e;
  }
}

/** Read-only contract call via simulation from a throwaway source (simulation does not check the source). */
export async function readContract(contract: string, method: string, args: xdr.ScVal[] = []): Promise<unknown> {
  const tx = builder(new Account(Keypair.random().publicKey(), "0")).addOperation(new Contract(contract).call(method, ...args)).setTimeout(60).build();
  const sim = await retry(() => soroban.simulateTransaction(tx), "simulate");
  if (rpc.Api.isSimulationError(sim)) throw Object.assign(new Error(sim.error), { simulation: true });
  return sim.result ? scValToNative(sim.result.retval) : undefined;
}

/** Contract call that returns undefined when the contract itself errors (e.g. not initialised); network errors still throw. */
export async function readContractOpt(contract: string, method: string, args: xdr.ScVal[] = []): Promise<unknown> {
  try { return await readContract(contract, method, args); } catch (e: any) { if (e?.simulation) return undefined; throw e; }
}

export async function readSoroswapPair(a: AssetKey, b: AssetKey) {
  let pair: string;
  try {
    pair = (await readContract(SOROSWAP_TESTNET.factory, "get_pair", [new Address(sacAddress(a)).toScVal(), new Address(sacAddress(b)).toScVal()])) as string;
  } catch (e: any) {
    if (e?.simulation) return undefined; // pair does not exist
    throw e;
  }
  const res = (await readContract(pair, "get_reserves")) as bigint[];
  return { address: pair, reserves: res.map(String) as [string, string] };
}

/** Ledgers left on each contract instance's TTL (<= 0 means archived). */
export async function readTtl(contracts: string[]): Promise<Record<string, number>> {
  if (!contracts.length) return {};
  const res = await retry(() => soroban.getLedgerEntries(...contracts.map((c) => new Contract(c).getFootprint())), "getLedgerEntries");
  const out: Record<string, number> = {};
  contracts.forEach((c) => {
    const key = new Contract(c).getFootprint().toXDR("base64");
    const e = res.entries.find((x) => x.key.toXDR("base64") === key);
    if (e?.liveUntilLedgerSeq !== undefined) out[c] = e.liveUntilLedgerSeq - res.latestLedger;
  });
  return out;
}

const opt = readContractOpt;

export async function readBlend(s: Scenario, r: Resolved): Promise<BlendState> {
  const { oracleAsset } = await import("./blend.js");
  const a = r.blend!;
  const ttl = await readTtl([a.comet, a.emitter, a.backstop, a.factory, a.oracle, ...Object.values(a.pools)]);
  const has = (c: string) => ttl[c] !== undefined;
  const stackReady = [a.comet, a.emitter, a.backstop, a.factory].every(has) && !!(await opt(a.comet, "get_total_supply")) && !!(await opt(a.emitter, "get_backstop"));
  const prices: BlendState["prices"] = {};
  if (has(a.oracle)) {
    for (const code of Object.keys(s.blend!.prices)) {
      const sac = sacAddress(r.assets[code]);
      const p = (await opt(a.oracle, "lastprice", [oracleAsset(sac)])) as { price: bigint; timestamp: bigint } | undefined;
      if (p) prices[sac] = { price: (Number(p.price) / 1e7).toFixed(7), ts: Number(p.timestamp) };
    }
  }
  const pools: BlendState["pools"] = {};
  for (const p of s.blend!.pools) {
    const pool = a.pools[p.name];
    if (!has(pool)) { pools[p.name] = { exists: false, status: null, reserves: [], backstopShares: "0", positions: {} }; continue; }
    const cfg = (await readContract(pool, "get_config")) as { status: number };
    const reserves = ((await opt(pool, "get_reserve_list")) as string[] | undefined) ?? [];
    const bd = has(a.backstop) ? ((await opt(a.backstop, "pool_data", [new Address(pool).toScVal()])) as { shares: bigint } | undefined) : undefined;
    const positions: Record<string, boolean> = {};
    for (const pos of p.positions) {
      const who = r.accounts[pos.account];
      const ps = (await opt(pool, "get_positions", [new Address(who).toScVal()])) as Record<string, Map<number, bigint> | Record<string, bigint>> | undefined;
      positions[who] = !!ps && Object.values(ps).some((m) => (m instanceof Map ? m.size : Object.keys(m ?? {}).length) > 0);
    }
    pools[p.name] = { exists: true, status: Number(cfg.status), reserves, backstopShares: String(bd?.shares ?? 0n), positions };
  }
  const latest = await retry(() => soroban.getLatestLedger(), "getLatestLedger");
  const now = Number((latest as any).closeTime ?? 0) || Math.floor(Date.now() / 1000);
  return { stackReady, oracleReady: has(a.oracle) && Object.keys(prices).length === Object.keys(s.blend!.prices).length, prices, pools, now };
}

export async function readChain(s: Scenario, r: Resolved): Promise<ChainState> {
  const state: ChainState = { accounts: {}, sacs: {}, soroswap: {} };
  await Promise.all(Object.values(r.accounts).map(async (addr) => { state.accounts[addr] = await readAccount(addr); }));
  await Promise.all(Object.entries(s.assets).filter(([, a]) => a.sac).map(async ([code]) => { state.sacs[r.assets[code]] = await sacDeployed(r.assets[code]); }));
  for (const p of s.soroswap) {
    const [a, b] = p.pair.split("/").map((c) => r.assets[c]);
    state.soroswap[`${a}|${b}`] = await readSoroswapPair(a, b);
  }
  if (s.blend && r.blend) state.blend = await readBlend(s, r);
  const live = async (ids: string[]) => Object.keys(await readTtl(ids));
  const contracts = [
    ...Object.entries(state.sacs).filter(([, ok]) => ok).map(([k]) => sacAddress(k)),
    ...Object.values(state.soroswap).flatMap((p) => (p ? [p.address] : [])),
    ...(r.blend ? await live([r.blend.comet, r.blend.emitter, r.blend.backstop, r.blend.factory, r.blend.oracle, ...Object.values(r.blend.pools)]) : []),
  ];
  // every id here is known to exist; RPC can lag a few seconds behind one we just created, so re-read instead of
  // planning without its TTL (an empty plan would end apply early and leave the TTL for the next run)
  state.ttl = await readTtl(contracts);
  for (let i = 0; i < 5 && contracts.some((c) => state.ttl![c] === undefined); i++) {
    await sleep(2000);
    Object.assign(state.ttl, await readTtl(contracts.filter((c) => state.ttl![c] === undefined)));
  }
  return state;
}

export { Networks, Asset };
