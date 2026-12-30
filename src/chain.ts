import { Account, Asset, Contract, Keypair, Networks, Address, scValToNative, xdr, rpc } from "@stellar/stellar-sdk";
import type { Scenario } from "./scenario.js";
import type { AssetKey, ChainAccount, ChainState, Resolved } from "./types.js";
import { horizon, soroban, retry, builder, TESTNET } from "./net.js";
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
  const page = await retry(() => horizon.offers().forAccount(addr).limit(200).call(), "offers");
  const offers = page.records.map((o: any) => ({ id: String(o.id), selling: keyOf(o.selling), buying: keyOf(o.buying), amount: o.amount, price_n: o.price_r.n, price_d: o.price_r.d }));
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
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return sim.result ? scValToNative(sim.result.retval) : undefined;
}

export async function readSoroswapPair(a: AssetKey, b: AssetKey) {
  let pair: string;
  try {
    pair = (await readContract(SOROSWAP_TESTNET.factory, "get_pair", [new Address(sacAddress(a)).toScVal(), new Address(sacAddress(b)).toScVal()])) as string;
  } catch (e: any) {
    if (/HostError|Error\(Contract/.test(String(e?.message ?? e))) return undefined; // pair does not exist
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

export async function readChain(s: Scenario, r: Resolved): Promise<ChainState> {
  const state: ChainState = { accounts: {}, sacs: {}, soroswap: {} };
  await Promise.all(Object.values(r.accounts).map(async (addr) => { state.accounts[addr] = await readAccount(addr); }));
  await Promise.all(Object.entries(s.assets).filter(([, a]) => a.sac).map(async ([code]) => { state.sacs[r.assets[code]] = await sacDeployed(r.assets[code]); }));
  for (const p of s.soroswap) {
    const [a, b] = p.pair.split("/").map((c) => r.assets[c]);
    state.soroswap[`${a}|${b}`] = await readSoroswapPair(a, b);
  }
  const contracts = [
    ...Object.entries(state.sacs).filter(([, ok]) => ok).map(([k]) => sacAddress(k)),
    ...Object.values(state.soroswap).flatMap((p) => (p ? [p.address] : [])),
  ];
  state.ttl = await readTtl(contracts);
  return state;
}

export { Networks, Asset };
