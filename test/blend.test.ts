// The private Blend stack against FakeLedger: deploy order, the precomputed addresses that break the backstop <-> factory
// constructor cycle, resuming a half-built stack, and re-runs that send nothing.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Address, Keypair, Networks, StrKey, hash, nativeToScVal, xdr } from "@stellar/stellar-sdk";
import { keccak_256 } from "@noble/hashes/sha3.js";
import { createHash } from "node:crypto";
import { FakeLedger, fastForward } from "./fake-ledger.js";
import { BLEND_TESTNET_WASM, blendAddresses, ensureBlendStack, ensureOracle, ensurePool, STABLE_RESERVE, VOLATILE_RESERVE } from "../src/blend.js";
import { toStroops } from "../src/amount.js";

// Contract id rule from the protocol (CAP-46), written out here rather than imported from src.
const idFrom = (deployer: string, salt: Buffer) => StrKey.encodeContract(Buffer.from(hash(xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
  networkId: Buffer.from(hash(Buffer.from(Networks.TESTNET))),
  contractIdPreimage: xdr.ContractIdPreimage.contractIdPreimageFromAddress(new xdr.ContractIdPreimageFromAddress({ address: new Address(deployer).toScAddress(), salt })),
})).toXDR())));

let fake: FakeLedger;
let admin: Keypair, a: ReturnType<typeof blendAddresses>; // fresh per test: net.ts remembers sequence numbers per account
const BLND = StrKey.encodeContract(Buffer.alloc(32, 1)), USDC = StrKey.encodeContract(Buffer.alloc(32, 2)), BTC = StrKey.encodeContract(Buffer.alloc(32, 3));
const saltOf = (p: string) => createHash("sha256").update(`test|${p}`).digest();
const tokens = { blnd: BLND, usdc: USDC, cometBlnd: toStroops("1000000"), cometUsdc: toStroops("25000") };
const fail = (m: string): never => { throw new Error(`HostError: Error(Contract, ${m})`); };
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });

function installBlend(f: FakeLedger) {
  const W = BLEND_TESTNET_WASM;
  f.handlers[W.comet] = (c, m, args, { send }) => {
    if (m === "get_total_supply") return c.state.supply ? i128(c.state.supply as bigint) : fail("not initialized");
    if (m === "init") { if (c.state.supply) fail("already initialized"); if (send) c.state.supply = 100n * 10_000_000n; return xdr.ScVal.scvVoid(); }
    if (m === "balance") return i128(args[0] === admin.publicKey() ? (c.state.supply as bigint) ?? 0n : 0n);
    return fail(`comet.${m}`);
  };
  f.handlers[W.emitter] = (c, m, args, { send }) => {
    if (m === "get_backstop") return c.state.backstop ? new Address(c.state.backstop as string).toScVal() : fail("not initialized");
    if (m === "initialize") { if (send) c.state.backstop = args[1]; return xdr.ScVal.scvVoid(); }
    return fail(`emitter.${m}`);
  };
  f.handlers[W.poolFactoryV2] = (c, m, args, { send, self }) => {
    if (m !== "deploy") return fail(`factory.${m}`);
    const [poolAdmin, , salt] = args as [string, string, Buffer];
    const id = idFrom(self, Buffer.from(keccak_256(Buffer.concat([salt, Buffer.from(poolAdmin)])))); // pool-factory v2 salt rule
    if (send) f.s.contracts.set(id, { liveUntil: f.ledger + 100_000, kind: "wasm", wasm: W.lendingPoolV2, state: { reserves: [], status: 6 } });
    return new Address(id).toScVal();
  };
  f.handlers[W.lendingPoolV2] = (c, m, args, { send }) => {
    const st = c.state as { reserves: string[]; queued?: string; status: number };
    if (m === "get_reserve_list") return xdr.ScVal.scvVec(st.reserves.map((r) => new Address(r).toScVal()));
    if (m === "queue_set_reserve") { if (send) st.queued = args[0] as string; return xdr.ScVal.scvVoid(); }
    if (m === "set_reserve") { if (st.queued !== args[0]) fail("not queued"); const index = st.reserves.length; if (send) st.reserves.push(args[0] as string); return nativeToScVal(index, { type: "u32" }); }
    if (m === "set_status") { if (send) st.status = args[0] as number; return xdr.ScVal.scvVoid(); }
    return fail(`pool.${m}`);
  };
  f.handlers[W.backstopV2] = (c, m, args, { send }) => {
    if (m === "deposit") { if (send) c.state[`shares:${args[1]}`] = args[2]; return i128(args[2] as bigint); }
    return fail(`backstop.${m}`);
  };
  f.handlers[W.oracleMock] = (c, m, args, { send }) => {
    if (m === "assets") return c.state.assets ? xdr.ScVal.scvVec((c.state.assets as string[]).map((x) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Stellar"), new Address(x).toScVal()]))) : fail("no data");
    if (m === "set_data") { if (send) c.state.assets = (args[2] as unknown[][]).map((x) => x[1] as string); return xdr.ScVal.scvVoid(); }
    if (m === "set_price_stable") { if (send) c.state.prices = args[0]; return xdr.ScVal.scvVoid(); }
    return fail(`oracle.${m}`);
  };
}

const run = async (fn: (log: (step: string, hash: string) => void) => Promise<unknown>) => {
  const steps: string[] = [];
  await fastForward(fn((s) => steps.push(s)));
  return steps;
};

beforeEach(() => {
  admin = Keypair.random();
  a = blendAddresses(admin.publicKey(), saltOf, ["main"]);
  vi.useFakeTimers();
  fake = new FakeLedger().install();
  installBlend(fake);
  fake.s.accounts.set(admin.publicKey(), { seq: 1n << 32n, bal: new Map([["native", toStroops("10000")]]) });
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("ensureBlendStack", () => {
  it("deploys comet, emitter, factory and backstop at the seed-derived addresses, wired to each other", async () => {
    const steps = await run((log) => ensureBlendStack(admin, a, tokens, log));
    expect(steps).toEqual(["blend: deploy comet", "blend: init comet 80/20", "blend: deploy emitter", "blend: init emitter", "blend: deploy pool factory", "blend: deploy backstop"]);
    for (const [part, id] of [["comet", a.comet], ["emitter", a.emitter], ["factory", a.factory], ["backstop", a.backstop]] as const) {
      expect(id).toBe(idFrom(admin.publicKey(), saltOf(part)));
      expect(fake.s.contracts.has(id)).toBe(true);
    }
    // factory is deployed before the backstop exists, yet its constructor already names the backstop's final address
    const factoryCtor = (fake.s.contracts.get(a.factory)!.state.ctor as any[])[0];
    expect(factoryCtor.backstop).toBe(a.backstop);
    expect(Buffer.from(factoryCtor.pool_hash).toString("hex")).toBe(BLEND_TESTNET_WASM.lendingPoolV2);
    expect((fake.s.contracts.get(a.backstop)!.state.ctor as any[]).slice(0, 5)).toEqual([a.comet, a.emitter, BLND, USDC, a.factory]);
    expect(fake.s.contracts.get(a.emitter)!.state.backstop).toBe(a.backstop);
  });

  it("is a no-op on a complete stack", async () => {
    await run((log) => ensureBlendStack(admin, a, tokens, log));
    const sent = fake.accepted.length;
    expect(await run((log) => ensureBlendStack(admin, a, tokens, log))).toEqual([]);
    expect(fake.accepted.length).toBe(sent);
  });

  it("resumes a stack that stopped after deploying the comet, without redeploying it", async () => {
    const steps1: string[] = [];
    fake.handlers[BLEND_TESTNET_WASM.comet] = ((orig) => (c: any, m: string, args: unknown[], ctx: any) => {
      if (m === "init" && ctx.send) throw new Error("crash mid-run");
      return orig(c, m, args, ctx);
    })(fake.handlers[BLEND_TESTNET_WASM.comet]);
    await expect(fastForward(ensureBlendStack(admin, a, tokens, (s) => steps1.push(s)))).rejects.toThrow();
    expect(steps1).toEqual(["blend: deploy comet"]);
    installBlend(fake); // the "process" restarts
    const steps2 = await run((log) => ensureBlendStack(admin, a, tokens, log));
    expect(steps2[0]).toBe("blend: init comet 80/20");
    expect(steps2).not.toContain("blend: deploy comet");
  });
});

describe("ensurePool and ensureOracle", () => {
  const reserves = [{ asset: USDC, config: STABLE_RESERVE }, { asset: BTC, config: VOLATILE_RESERVE }];

  it("deploys the pool at the keccak(salt || admin) address, adds reserves in order, deposits and activates", async () => {
    await run((log) => ensureBlendStack(admin, a, tokens, log));
    await run((log) => ensureOracle(admin, a, { [USDC]: 10_000_000n, [BTC]: 950_000_000_000n }, log));
    const steps = await run((log) => ensurePool(admin, a, "main", { reserves, deposit: 0n, activate: true, log }));
    expect(steps).toEqual(["blend: deploy pool main", "blend: queue_set_reserve main#0", "blend: set_reserve main#0", "blend: queue_set_reserve main#1",
      "blend: set_reserve main#1", "blend: backstop deposit for main", "blend: set_status(0) main"]);
    const pool = fake.s.contracts.get(a.pools.main)!;
    expect(pool.state).toMatchObject({ reserves: [USDC, BTC], status: 0 });
    expect(fake.s.contracts.get(a.backstop)!.state[`shares:${a.pools.main}`]).toBe(100n * 10_000_000n); // all the admin's comet LP
  });

  it("skips what exists: a re-run with nothing missing sends nothing", async () => {
    await run((log) => ensureBlendStack(admin, a, tokens, log));
    await run((log) => ensurePool(admin, a, "main", { reserves, deposit: null, activate: false, log }));
    const sent = fake.accepted.length;
    expect(await run((log) => ensurePool(admin, a, "main", { reserves, deposit: null, activate: false, log }))).toEqual([]);
    expect(fake.accepted.length).toBe(sent);
  });

  it("oracle: set_data only when the asset list changes; prices are always refreshed", async () => {
    const prices = { [USDC]: 10_000_000n, [BTC]: 950_000_000_000n };
    expect(await run((log) => ensureOracle(admin, a, prices, log))).toEqual(["blend: deploy mock oracle", "blend: oracle set_data", "blend: oracle set_price_stable"]);
    expect(await run((log) => ensureOracle(admin, a, prices, log))).toEqual(["blend: oracle set_price_stable"]);
    // prices go in the oracle's sorted asset order
    const assets = fake.s.contracts.get(a.oracle)!.state.assets as string[];
    expect(assets).toEqual([USDC, BTC].sort());
    expect(fake.s.contracts.get(a.oracle)!.state.prices).toEqual(assets.map((x) => prices[x]));
  });
});
