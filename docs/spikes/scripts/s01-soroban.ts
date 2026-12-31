// Spike S01 part 2: Soroswap pair + Blend v2 pool on public testnet deployments, fresh keys only.
import { Keypair, Asset, Operation, Contract, nativeToScVal, scValToNative, Address } from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { horizon, submitClassic, submitSoroban, simulateRead, builder, soroban } from "../../../src/net.js";

const PASS = "Test SDF Network ; September 2015";
const keys: Record<string, string> = JSON.parse(readFileSync(".seedbed/spike-keys.json", "utf8"));
const issuer = Keypair.fromSecret(keys.issuer), dist = Keypair.fromSecret(keys.dist);
const log = (k: string, v: unknown) => console.log(k.padEnd(28), typeof v === "string" ? v : JSON.stringify(v, (_, x) => typeof x === "bigint" ? x.toString() : x));
const A = new Asset("SPKA", issuer.publicKey()), B = new Asset("SPKB", issuer.publicKey());
const sac = (a: Asset) => a.contractId(PASS);
const step = process.argv[2] ?? "all";

async function invoke(contract: string, method: string, args: any[], signer = dist) {
  const acct = await soroban.getAccount(signer.publicKey());
  const tx = builder(acct, "1000000").addOperation(new Contract(contract).call(method, ...args)).setTimeout(60).build();
  return submitSoroban(tx, [signer]);
}
async function read(contract: string, method: string, args: any[] = []) {
  const acct = await soroban.getAccount(dist.publicKey());
  const tx = builder(acct).addOperation(new Contract(contract).call(method, ...args)).setTimeout(60).build();
  const v = await simulateRead(tx); return v ? scValToNative(v) : undefined;
}
const addr = (s: string) => new Address(s).toScVal();
const i128 = (n: bigint) => nativeToScVal(n, { type: "i128" });

if (step === "all" || step === "soroswap") {
  // second asset + SAC
  const acct = await horizon.loadAccount(dist.publicKey());
  if (!acct.balances.some((b: any) => b.asset_code === "SPKB")) {
    const tx = builder(acct).addOperation(Operation.changeTrust({ asset: B }))
      .addOperation(Operation.payment({ source: issuer.publicKey(), destination: dist.publicKey(), asset: B, amount: "100000" }))
      .setTimeout(60).build();
    tx.sign(dist, issuer); log("SPKB trust+mint", await submitClassic(tx));
    const a2 = await soroban.getAccount(dist.publicKey());
    log("SPKB SAC deploy", (await submitSoroban(builder(a2, "1000000").addOperation(Operation.createStellarAssetContract({ asset: B })).setTimeout(60).build(), [dist])).hash);
  }
  const FACTORY = "CDP3HMUH6SMS3S7NPGNDJLULCOXXEPSHY4JKUKMBNQMATHDHWXRRJTBY", ROUTER = "CCJUD55AG6W5HAI5LRVNKAE5WDP5XGZBUDS5WNTIVDU7O264UZZE7BRD";
  log("soroswap pairs before", await read(FACTORY, "all_pairs_length"));
  const deadline = nativeToScVal(BigInt(Math.floor(Date.now() / 1000) + 600), { type: "u64" });
  const r = await invoke(ROUTER, "add_liquidity", [addr(sac(A)), addr(sac(B)), i128(1000_0000000n), i128(1080_0000000n), i128(0n), i128(0n), addr(dist.publicKey()), deadline]);
  log("soroswap add_liquidity tx", r.hash);
  log("soroswap pair", await read(FACTORY, "get_pair", [addr(sac(A)), addr(sac(B))]));
}

if (step === "all" || step === "blend") {
  const FACTORY = "CDV6RX4CGPCOKGTBFS52V3LMWQGZN3LCQTXF5RVPOOCG4XVMHXQ4NTF6", ORACLE = "CAZOKR2Y5E2OSWSIBRVZMJ47RUTQPIGVWSAQ2UISGAVC46XKPGDG5PKI", BACKSTOP = "CBDVWXT433PRVTUNM56C3JREF3HIZHRBA64NB2C3B2UNCKIS65ZYCLZA";
  const salt = nativeToScVal(randomBytes(32));
  const r = await invoke(FACTORY, "deploy", [addr(dist.publicKey()), nativeToScVal("seedbed-spike"), salt, addr(ORACLE), nativeToScVal(1000000, { type: "u32" }), nativeToScVal(4, { type: "u32" }), i128(0n)]);
  const pool = scValToNative(r.returnValue!);
  log("blend pool deploy tx", r.hash); log("blend pool", pool);
  log("blend pool config", await read(pool, "get_config"));
  log("backstop pool data", await read(BACKSTOP, "pool_data", [addr(pool)]));
  for (const status of [0, 1, 3]) {
    try { log(`set_status(${status}) tx`, (await invoke(pool, "set_status", [nativeToScVal(status, { type: "u32" })])).hash); log("config", await read(pool, "get_config")); }
    catch (e: any) { log(`set_status(${status}) FAILED`, String(e.message).slice(0, 300)); }
  }
  try { log("update_status tx", (await invoke(pool, "update_status", [])).hash); } catch (e: any) { log("update_status FAILED", String(e.message).slice(0, 300)); }
  writeFileSync(".seedbed/spike-blend-pool.txt", pool);
}
