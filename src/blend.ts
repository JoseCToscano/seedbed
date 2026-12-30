// Private Blend v2 stack on testnet, deployed from the wasm hashes Blend already uploaded there.
// Why: a pool on the shared deployment cannot be activated without Blend's own BLND:USDC backstop (S01, #1204).
// With our own BLND-like/USDC-like tokens we own the comet, backstop and factory, so activation is permissionless.
import { Address, Contract, Keypair, Operation, StrKey, hash, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { randomBytes } from "node:crypto";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { sendSorobanOp, soroban, TESTNET } from "./net.js";
import { readContract, readContractOpt } from "./chain.js";

/** Wasm hashes uploaded to testnet by Blend (blend-capital/blend-utils testnet.contracts.json). */
export const BLEND_TESTNET_WASM = {
  comet: "8abc28913035c07411ed5d134e6bfeab4723d97ddd4d1a22a0605d35c94d1a36",
  oracleMock: "66c0b87b5eb481be594175d59e66ec9a9ac8945be0fec4e09f6c28bf7a1708be",
  poolFactoryV2: "31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9",
  backstopV2: "c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2",
  lendingPoolV2: "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e",
  emitter: "438a5528cff17ede6fe515f095c43c5f15727af17d006971485e52462e7e7b89",
} as const;

export const REQUEST = { supply: 0, withdraw: 1, supplyCollateral: 2, withdrawCollateral: 3, borrow: 4, repay: 5 } as const;
/** Pool status codes (blend-contracts-v2 pool/src/pool/status.rs). */
export const POOL_STATUS: Record<number, string> = { 0: "admin active", 1: "active", 2: "admin on ice", 3: "on ice", 4: "admin frozen", 5: "frozen", 6: "setup" };

export interface BlendStack { blnd: string; usdc: string; comet: string; emitter: string; backstop: string; poolFactory: string }
export interface ReserveConfig {
  index: number; decimals: number; c_factor: number; l_factor: number; util: number; max_util: number;
  r_base: number; r_one: number; r_two: number; r_three: number; reactivity: number; supply_cap: bigint; enabled: boolean;
}
export interface Request { request_type: number; address: string; amount: bigint }
export type TxLog = (step: string, hash: string) => void;

// ---- ScVal helpers ----
export const addr = (s: string) => new Address(s).toScVal();
export const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });
export const u32 = (n: number) => nativeToScVal(n, { type: "u32" });
/** Soroban #[contracttype] struct: map with symbol keys in sorted order. */
const struct = (fields: Record<string, xdr.ScVal>) =>
  xdr.ScVal.scvMap(Object.keys(fields).sort().map((k) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: fields[k] })));
export const oracleAsset = (contract: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), addr(contract)]);

export const reserveConfigScVal = (c: ReserveConfig) => struct({
  c_factor: u32(c.c_factor), decimals: u32(c.decimals), enabled: xdr.ScVal.scvBool(c.enabled), index: u32(c.index),
  l_factor: u32(c.l_factor), max_util: u32(c.max_util), r_base: u32(c.r_base), r_one: u32(c.r_one), r_three: u32(c.r_three),
  r_two: u32(c.r_two), reactivity: u32(c.reactivity), supply_cap: i128(c.supply_cap), util: u32(c.util),
});

/** Default reserve config, the values Blend's own testnet mock uses for USDC (7 decimals, 95% c/l factor). */
export const STABLE_RESERVE: Omit<ReserveConfig, "index"> = {
  decimals: 7, c_factor: 950_0000, l_factor: 950_0000, util: 700_0000, max_util: 950_0000,
  r_base: 5000, r_one: 30_0000, r_two: 100_0000, r_three: 1_000_0000, reactivity: 20, supply_cap: 2n ** 127n - 1n, enabled: true,
};
/** Volatile asset config (Blend mock's XLM values: 90% c/l factor). */
export const VOLATILE_RESERVE: Omit<ReserveConfig, "index"> = {
  ...STABLE_RESERVE, c_factor: 900_0000, l_factor: 900_0000, util: 500_0000, r_two: 200_0000, reactivity: 50,
};

// ---- tx helpers ----
/** Contract id a deployer will get for a salt (lets us break the backstop <-> factory constructor cycle). */
export function contractIdFor(deployer: string, salt: Buffer): string {
  const preimage = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: Buffer.from(hash(Buffer.from(TESTNET.passphrase))),
    contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(
      new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt })),
  }));
  return StrKey.encodeContract(Buffer.from(hash(preimage.toXDR())));
}

const send = (signer: Keypair, op: xdr.Operation) => sendSorobanOp(signer, op);
export const invoke = (signer: Keypair, contract: string, method: string, args: xdr.ScVal[] = []) =>
  send(signer, new Contract(contract).call(method, ...args));

export async function deployWasm(signer: Keypair, wasmHash: string, constructorArgs: xdr.ScVal[] = [], salt = randomBytes(32)) {
  const expected = contractIdFor(signer.publicKey(), salt);
  const r = await send(signer, Operation.createCustomContract({
    address: new Address(signer.publicKey()), wasmHash: Buffer.from(wasmHash, "hex"), salt, constructorArgs,
  }));
  const id = scValToNative(r.returnValue!) as string;
  if (id !== expected) throw new Error(`contract id mismatch: got ${id}, precomputed ${expected}`);
  return { id, hash: r.hash };
}

// ---- deterministic addresses: same seed => same Blend stack after a reset ----

export interface BlendAddrs {
  admin: string; comet: string; emitter: string; backstop: string; factory: string; oracle: string;
  pools: Record<string, string>;
  /** hex salts by part name ("comet", "pool:main", ...) */
  salts: Record<string, string>;
}

/** Pool factory v2 derives the pool salt as keccak256(salt || admin strkey) and deploys from itself. */
export function poolIdFor(factory: string, admin: string, salt: Buffer): string {
  return contractIdFor(factory, Buffer.from(keccak_256(Buffer.concat([salt, Buffer.from(admin)]))));
}

export function blendAddresses(admin: string, saltOf: (part: string) => Buffer, poolNames: string[]): BlendAddrs {
  const salts: Record<string, string> = {};
  const id = (part: string, deployer = admin) => { const s = saltOf(part); salts[part] = s.toString("hex"); return contractIdFor(deployer, s); };
  const [comet, emitter, backstop, factory, oracle] = ["comet", "emitter", "backstop", "factory", "oracle"].map((p) => id(p));
  const pools = Object.fromEntries(poolNames.map((n) => { const s = saltOf(`pool:${n}`); salts[`pool:${n}`] = s.toString("hex"); return [n, poolIdFor(factory, admin, s)]; }));
  return { admin, comet, emitter, backstop, factory, oracle, pools, salts };
}

async function exists(contract: string): Promise<boolean> {
  const r = await soroban.getLedgerEntries(new Contract(contract).getFootprint());
  return r.entries.length > 0;
}
const salt = (a: BlendAddrs, part: string) => Buffer.from(a.salts[part], "hex");
const tryRead = readContractOpt;

/**
 * Deploys whatever is missing of: comet (BLND/USDC 80/20, controller = admin), emitter, pool factory, backstop.
 * `admin` must be able to send `cometBlnd` BLND and `cometUsdc` USDC (holder or issuer); it gets all comet LP tokens.
 */
export async function ensureBlendStack(admin: Keypair, a: BlendAddrs, t: { blnd: string; usdc: string; cometBlnd: bigint; cometUsdc: bigint }, log: TxLog) {
  const me = admin.publicKey();
  if (!(await exists(a.comet))) log("blend: deploy comet", (await deployWasm(admin, BLEND_TESTNET_WASM.comet, [], salt(a, "comet"))).hash);
  if (!((await tryRead(a.comet, "get_total_supply")) as bigint | undefined)) {
    log("blend: init comet 80/20", (await invoke(admin, a.comet, "init", [
      addr(me), xdr.ScVal.scvVec([addr(t.blnd), addr(t.usdc)]), xdr.ScVal.scvVec([i128(8_000_000n), i128(2_000_000n)]),
      xdr.ScVal.scvVec([i128(t.cometBlnd), i128(t.cometUsdc)]), i128(30_000n), // 0.3% swap fee
    ])).hash);
  }
  if (!(await exists(a.emitter))) log("blend: deploy emitter", (await deployWasm(admin, BLEND_TESTNET_WASM.emitter, [], salt(a, "emitter"))).hash);
  if (!(await tryRead(a.emitter, "get_backstop"))) log("blend: init emitter", (await invoke(admin, a.emitter, "initialize", [addr(t.blnd), addr(a.backstop), addr(a.comet)])).hash);
  if (!(await exists(a.factory))) {
    log("blend: deploy pool factory", (await deployWasm(admin, BLEND_TESTNET_WASM.poolFactoryV2, [struct({
      backstop: addr(a.backstop), blnd_id: addr(t.blnd), pool_hash: xdr.ScVal.scvBytes(Buffer.from(BLEND_TESTNET_WASM.lendingPoolV2, "hex")),
    })], salt(a, "factory"))).hash);
  }
  if (!(await exists(a.backstop))) {
    log("blend: deploy backstop", (await deployWasm(admin, BLEND_TESTNET_WASM.backstopV2, [
      addr(a.comet), addr(a.emitter), addr(t.blnd), addr(t.usdc), addr(a.factory), xdr.ScVal.scvVec([]),
    ], salt(a, "backstop"))).hash);
  }
}

/** Deploys Blend's mock oracle if missing (base USD, 7 decimals) and sets prices (7-decimal USD per token). */
export async function ensureOracle(admin: Keypair, a: BlendAddrs, prices: Record<string, bigint>, log: TxLog) {
  const assets = Object.keys(prices).sort();
  if (!(await exists(a.oracle))) log("blend: deploy mock oracle", (await deployWasm(admin, BLEND_TESTNET_WASM.oracleMock, [], salt(a, "oracle"))).hash);
  const listed = ((await tryRead(a.oracle, "assets")) as unknown[] | undefined)?.map((x: any) => String(Array.isArray(x) ? x[1] : x)) ?? [];
  if (listed.join() !== assets.join()) {
    log("blend: oracle set_data", (await invoke(admin, a.oracle, "set_data", [
      addr(admin.publicKey()), xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol("USD")]),
      xdr.ScVal.scvVec(assets.map(oracleAsset)), u32(7), u32(300),
    ])).hash);
  }
  // set_price_stable stamps prices with the ledger time; Blend rejects prices older than 24 h (#1210), so apply refreshes them.
  log("blend: oracle set_price_stable", (await invoke(admin, a.oracle, "set_price_stable", [xdr.ScVal.scvVec(assets.map((x) => i128(prices[x])))])).hash);
}

/**
 * Deploys a pool from our factory if missing, adds missing reserves (immediate while in Setup), deposits comet LP into the
 * backstop if it has no shares, and sets the pool active.
 */
export async function ensurePool(admin: Keypair, a: BlendAddrs, name: string, opts: {
  reserves: Array<{ asset: string; config: Omit<ReserveConfig, "index"> }>; deposit: bigint | null; activate: boolean; log: TxLog;
}) {
  const me = admin.publicKey(), pool = a.pools[name], log = opts.log;
  if (!(await exists(pool))) {
    const d = await invoke(admin, a.factory, "deploy", [addr(me), nativeToScVal(name), xdr.ScVal.scvBytes(salt(a, `pool:${name}`)), addr(a.oracle), u32(1_000_000), u32(Math.min(60, Math.max(4, 2 * opts.reserves.length))), i128(0n)]);
    const got = scValToNative(d.returnValue!) as string;
    if (got !== pool) throw new Error(`pool address mismatch: got ${got}, precomputed ${pool}`);
    log(`blend: deploy pool ${name}`, d.hash);
  }
  const have = ((await readContract(pool, "get_reserve_list")) as string[]) ?? [];
  for (const r of opts.reserves) {
    if (have.includes(r.asset)) continue;
    const index = have.length;
    log(`blend: queue_set_reserve ${name}#${index}`, (await invoke(admin, pool, "queue_set_reserve", [addr(r.asset), reserveConfigScVal({ ...r.config, index })])).hash);
    log(`blend: set_reserve ${name}#${index}`, (await invoke(admin, pool, "set_reserve", [addr(r.asset)])).hash);
    have.push(r.asset);
  }
  if (opts.deposit !== null) {
    const lp = opts.deposit > 0n ? opts.deposit : ((await readContract(a.comet, "balance", [addr(me)])) as bigint);
    log(`blend: backstop deposit for ${name}`, (await invoke(admin, a.backstop, "deposit", [addr(me), addr(pool), i128(lp)])).hash);
  }
  if (opts.activate) log(`blend: set_status(0) ${name}`, (await invoke(admin, pool, "set_status", [u32(0)])).hash);
}

/** Mint `lp` comet LP tokens to the admin (who must be able to pay BLND and USDC, e.g. as their issuer). */
export async function joinComet(admin: Keypair, a: BlendAddrs, lp: bigint, log: TxLog) {
  const max = i128(2n ** 100n); // the admin issues both tokens, so no practical cap is needed
  log("blend: comet join_pool", (await invoke(admin, a.comet, "join_pool", [i128(lp), xdr.ScVal.scvVec([max, max]), addr(admin.publicKey())])).hash);
}

/** One pool `submit` for a user (supply, collateral, borrow, ...). The user signs and must hold the assets. */
export async function seedBlendPool(pool: string, user: Keypair, requests: Request[]) {
  const me = user.publicKey();
  const reqs = xdr.ScVal.scvVec(requests.map((r) => struct({ address: addr(r.address), amount: i128(r.amount), request_type: u32(r.request_type) })));
  return invoke(user, pool, "submit", [addr(me), addr(me), addr(me), reqs]);
}
