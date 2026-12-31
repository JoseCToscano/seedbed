// Spike S02: private Blend v2 stack on testnet with own BLND-like/USDC-like tokens, through to a real borrow.
// Note: written against src/blend.ts as of commit 56e91e5 (deployBlendStack/deployBlendPool with random salts). The module is
// now ensure-style with deterministic salts and is driven by the `blend:` section of seedbed.yaml; see examples/lending-demo.yaml.
// Run: npx tsx docs/spikes/scripts/s02-blend-stack.ts   (re-runs skip finished steps; state in .seedbed/s02-blend-state.json)
import { Asset, Keypair, Operation } from "@stellar/stellar-sdk";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { builder, friendbot, horizon, soroban, submitClassic, submitSoroban, TESTNET } from "../../../src/net.js";
import { readContract } from "../../../src/chain.js";
import { addr, deployBlendPool, deployBlendStack, deployMockOracle, POOL_STATUS, REQUEST, seedBlendPool, STABLE_RESERVE, VOLATILE_RESERVE, type BlendStack } from "../../../src/blend.js";

const KEYS = ".seedbed/s02-keys.json", STATE = ".seedbed/s02-blend-state.json";
mkdirSync(".seedbed", { recursive: true });
if (!existsSync(KEYS)) {
  const k = Object.fromEntries(["issuer", "admin", "lender", "borrower"].map((n) => [n, Keypair.random().secret()]));
  writeFileSync(KEYS, JSON.stringify(k, null, 2), { mode: 0o600 });
}
const kp = Object.fromEntries(Object.entries(JSON.parse(readFileSync(KEYS, "utf8")) as Record<string, string>).map(([n, s]) => [n, Keypair.fromSecret(s)]));
const { issuer, admin, lender, borrower } = kp;

type State = { accounts?: Record<string, string>; tokens?: { blnd: string; usdc: string; xlm: string }; stack?: BlendStack; oracle?: string; pool?: string; status?: number; txs: Array<{ step: string; hash: string }>; result?: unknown };
const state: State = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : { txs: [] };
const save = () => writeFileSync(STATE, JSON.stringify(state, (_, v) => typeof v === "bigint" ? v.toString() : v, 2));
const log = (step: string, hash: string) => { console.log(step.padEnd(28), `https://stellar.expert/explorer/testnet/tx/${hash}`); state.txs.push({ step, hash }); save(); };

const BLND = new Asset("BLND", issuer.publicKey()), USDC = new Asset("USDC", issuer.publicKey());
const U = 10_000_000n; // 7 decimals

// 1. accounts, own tokens, SACs
if (!state.tokens) {
  for (const k of [issuer, admin, lender, borrower]) await friendbot(k.publicKey());
  const acct = await horizon.loadAccount(issuer.publicKey());
  const tx = builder(acct);
  for (const [who, assets] of [[admin, [BLND, USDC]], [lender, [USDC]], [borrower, [USDC]]] as const)
    for (const a of assets) tx.addOperation(Operation.changeTrust({ asset: a, source: who.publicKey() }));
  tx.addOperation(Operation.payment({ destination: admin.publicKey(), asset: BLND, amount: "10000000" }))
    .addOperation(Operation.payment({ destination: admin.publicKey(), asset: USDC, amount: "1000000" }))
    .addOperation(Operation.payment({ destination: lender.publicKey(), asset: USDC, amount: "100000" }));
  const built = tx.setTimeout(120).build();
  built.sign(issuer, admin, lender, borrower);
  log("trustlines + mint", await submitClassic(built));
  for (const a of [BLND, USDC]) {
    const op = Operation.createStellarAssetContract({ asset: a });
    log(`SAC ${a.code}`, (await submitSoroban(builder(await soroban.getAccount(admin.publicKey()), "1000000").addOperation(op).setTimeout(120).build(), [admin])).hash);
  }
  state.accounts = Object.fromEntries(Object.entries(kp).map(([n, k]) => [n, k.publicKey()]));
  state.tokens = { blnd: BLND.contractId(TESTNET.passphrase), usdc: USDC.contractId(TESTNET.passphrase), xlm: Asset.native().contractId(TESTNET.passphrase) };
  save();
}
const t = state.tokens!;

// 2-3. comet + emitter + backstop + pool factory
if (!state.stack) {
  // 1M BLND / 25k USDC at 80/20 => backstop holding all LP has blnd^4*usdc = 2.5e28 >= threshold 1e25 (100k^5).
  state.stack = await deployBlendStack({ admin, blnd: t.blnd, usdc: t.usdc, cometBlnd: 1_000_000n * U, cometUsdc: 25_000n * U, log });
  save();
}
// 4. oracle: USDC $1, XLM $0.10
if (!state.oracle) { state.oracle = await deployMockOracle(admin, { [t.usdc]: 1n * U, [t.xlm]: U / 10n }, log); save(); }

// 5-7. pool + reserves + backstop deposit + active
if (!state.pool) {
  const r = await deployBlendPool({ admin, stack: state.stack, name: "seedbed-s02", oracle: state.oracle,
    reserves: [{ asset: t.usdc, config: STABLE_RESERVE }, { asset: t.xlm, config: VOLATILE_RESERVE }], log });
  state.pool = r.pool; state.status = r.status; save();
}
console.log("pool", state.pool, "status", state.status, POOL_STATUS[state.status!]);
console.log("backstop pool_data", await readContract(state.stack.backstop, "pool_data", [addr(state.pool)]));

// 8. lender supplies USDC, borrower posts XLM collateral and borrows USDC
if (!state.result) {
  log("lender supply 10k USDC", (await seedBlendPool(state.pool, lender, [{ request_type: REQUEST.supply, address: t.usdc, amount: 10_000n * U }])).hash);
  log("borrower 5k XLM + borrow 100 USDC", (await seedBlendPool(state.pool, borrower, [
    { request_type: REQUEST.supplyCollateral, address: t.xlm, amount: 5_000n * U },
    { request_type: REQUEST.borrow, address: t.usdc, amount: 100n * U },
  ])).hash);
  const positions = await readContract(state.pool, "get_positions", [addr(borrower.publicKey())]);
  const usdcBal = await readContract(t.usdc, "balance", [addr(borrower.publicKey())]);
  state.result = { borrowerPositions: positions, borrowerUsdc: usdcBal };
  save();
}
console.log("result", JSON.stringify(state.result, (_, v) => typeof v === "bigint" ? v.toString() : v));
