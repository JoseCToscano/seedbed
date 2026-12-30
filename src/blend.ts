// Private Blend v2 stack on testnet, deployed from the wasm hashes Blend already uploaded there.
// Why: a pool on the shared deployment cannot be activated without Blend's own BLND:USDC backstop (S01, #1204).
// With our own BLND-like/USDC-like tokens we own the comet, backstop and factory, so activation is permissionless.
import { Address, Contract, Keypair, Operation, StrKey, hash, nativeToScVal, scValToNative, xdr } from "@stellar/stellar-sdk";
import { randomBytes } from "node:crypto";
import { builder, soroban, submitSoroban, TESTNET } from "./net.js";
import { readContract } from "./chain.js";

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
const oracleAsset = (contract: string) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), addr(contract)]);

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

async function send(signer: Keypair, op: xdr.Operation) {
  const acct = await soroban.getAccount(signer.publicKey());
  return submitSoroban(builder(acct, "1000000").addOperation(op).setTimeout(120).build(), [signer]);
}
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

// ---- the three public steps ----

/**
 * Deploys comet (BLND/USDC 80/20, controller = admin), emitter, backstop and pool factory.
 * `admin` must hold `cometBlnd` BLND and `cometUsdc` USDC; it ends up holding all comet LP tokens.
 */
export async function deployBlendStack(opts: {
  admin: Keypair; blnd: string; usdc: string; cometBlnd: bigint; cometUsdc: bigint; log?: TxLog;
}): Promise<BlendStack> {
  const { admin, blnd, usdc } = opts;
  const log = opts.log ?? (() => {});
  const me = admin.publicKey();

  const comet = await deployWasm(admin, BLEND_TESTNET_WASM.comet);
  log("comet deploy", comet.hash);
  log("comet init", (await invoke(admin, comet.id, "init", [
    addr(me), xdr.ScVal.scvVec([addr(blnd), addr(usdc)]), xdr.ScVal.scvVec([i128(8_000_000n), i128(2_000_000n)]),
    xdr.ScVal.scvVec([i128(opts.cometBlnd), i128(opts.cometUsdc)]), i128(30_000n), // 0.3% swap fee
  ])).hash);

  const backstopSalt = randomBytes(32), factorySalt = randomBytes(32);
  const backstop = contractIdFor(me, backstopSalt), poolFactory = contractIdFor(me, factorySalt);

  const emitter = await deployWasm(admin, BLEND_TESTNET_WASM.emitter);
  log("emitter deploy", emitter.hash);
  log("emitter initialize", (await invoke(admin, emitter.id, "initialize", [addr(blnd), addr(backstop), addr(comet.id)])).hash);

  const f = await deployWasm(admin, BLEND_TESTNET_WASM.poolFactoryV2, [struct({
    backstop: addr(backstop), blnd_id: addr(blnd), pool_hash: xdr.ScVal.scvBytes(Buffer.from(BLEND_TESTNET_WASM.lendingPoolV2, "hex")),
  })], factorySalt);
  log("pool factory deploy", f.hash);

  const b = await deployWasm(admin, BLEND_TESTNET_WASM.backstopV2, [
    addr(comet.id), addr(emitter.id), addr(blnd), addr(usdc), addr(poolFactory), xdr.ScVal.scvVec([]),
  ], backstopSalt);
  log("backstop deploy", b.hash);

  return { blnd, usdc, comet: comet.id, emitter: emitter.id, backstop, poolFactory };
}

/** Deploys Blend's mock oracle (base USD, 7 decimals) and sets stable prices. Prices are 7-decimal USD. */
export async function deployMockOracle(admin: Keypair, prices: Record<string, bigint>, log: TxLog = () => {}): Promise<string> {
  const o = await deployWasm(admin, BLEND_TESTNET_WASM.oracleMock);
  log("oracle deploy", o.hash);
  const assets = Object.keys(prices);
  log("oracle set_data", (await invoke(admin, o.id, "set_data", [
    addr(admin.publicKey()), xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol("USD")]),
    xdr.ScVal.scvVec(assets.map(oracleAsset)), u32(7), u32(300),
  ])).hash);
  // shortcut: set_price_stable stamps prices with the current time; Blend rejects prices older than 24 h (#1210), re-run to refresh.
  log("oracle set_price_stable", (await invoke(admin, o.id, "set_price_stable", [xdr.ScVal.scvVec(assets.map((a) => i128(prices[a])))])).hash);
  return o.id;
}

/**
 * Deploys a pool from our factory, adds reserves (immediate while the pool is in Setup), deposits comet LP
 * into the backstop and sets the pool to Active (status 0). Default deposit: all of admin's LP tokens.
 */
export async function deployBlendPool(opts: {
  admin: Keypair; stack: BlendStack; name: string; oracle: string; reserves: Array<{ asset: string; config: Omit<ReserveConfig, "index"> }>;
  backstopTakeRate?: number; maxPositions?: number; backstopDeposit?: bigint; log?: TxLog;
}): Promise<{ pool: string; status: number }> {
  const { admin, stack } = opts;
  const log = opts.log ?? (() => {});
  const me = admin.publicKey();
  const d = await invoke(admin, stack.poolFactory, "deploy", [
    addr(me), nativeToScVal(opts.name), xdr.ScVal.scvBytes(randomBytes(32)), addr(opts.oracle),
    u32(opts.backstopTakeRate ?? 1_000_000), u32(opts.maxPositions ?? 4), i128(0n),
  ]);
  const pool = scValToNative(d.returnValue!) as string;
  log("pool deploy", d.hash);

  for (const [index, r] of opts.reserves.entries()) {
    log(`queue_set_reserve ${index}`, (await invoke(admin, pool, "queue_set_reserve", [addr(r.asset), reserveConfigScVal({ ...r.config, index })])).hash);
    log(`set_reserve ${index}`, (await invoke(admin, pool, "set_reserve", [addr(r.asset)])).hash);
  }

  const lp = opts.backstopDeposit ?? BigInt(await readContract(stack.comet, "balance", [addr(me)]) as bigint);
  log("backstop deposit", (await invoke(admin, stack.backstop, "deposit", [addr(me), addr(pool), i128(lp)])).hash);
  log("set_status(0)", (await invoke(admin, pool, "set_status", [u32(0)])).hash);
  const cfg = await readContract(pool, "get_config") as { status: number };
  return { pool, status: Number(cfg.status) };
}

/** One pool `submit` for a user (supply, collateral, borrow, ...). The user signs and must hold the assets. */
export async function seedBlendPool(pool: string, user: Keypair, requests: Request[]) {
  const me = user.publicKey();
  const reqs = xdr.ScVal.scvVec(requests.map((r) => struct({ address: addr(r.address), amount: i128(r.amount), request_type: u32(r.request_type) })));
  return invoke(user, pool, "submit", [addr(me), addr(me), addr(me), reqs]);
}
