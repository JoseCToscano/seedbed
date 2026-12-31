// Spike S01 part 1: classic asset + SAC + trustline + SDEX offer + classic AMM, with fresh keys.
import { Keypair, Asset, Operation, LiquidityPoolAsset, getLiquidityPoolId, LiquidityPoolFeeV18 } from "@stellar/stellar-sdk";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { horizon, friendbot, submitClassic, submitSoroban, builder, soroban } from "../../../src/net.js";

const KEYFILE = ".seedbed/spike-keys.json";
mkdirSync(".seedbed", { recursive: true });
const keys: Record<string, string> = existsSync(KEYFILE) ? JSON.parse(readFileSync(KEYFILE, "utf8")) : {};
const kp = (n: string) => { if (!keys[n]) keys[n] = Keypair.random().secret(); return Keypair.fromSecret(keys[n]); };
const issuer = kp("issuer"), dist = kp("dist");
writeFileSync(KEYFILE, JSON.stringify(keys), { mode: 0o600 });
const log = (k: string, v: string) => console.log(k.padEnd(28), v);

for (const a of [issuer, dist]) { await friendbot(a.publicKey()); }
log("issuer", issuer.publicKey()); log("dist", dist.publicKey());
const A = new Asset("SPKA", issuer.publicKey());

// trustline + mint + offer
let acct = await horizon.loadAccount(dist.publicKey());
let tx = builder(acct).addOperation(Operation.changeTrust({ asset: A }))
  .addOperation(Operation.payment({ source: issuer.publicKey(), destination: dist.publicKey(), asset: A, amount: "100000" }))
  .addOperation(Operation.manageSellOffer({ selling: A, buying: Asset.native(), amount: "100", price: "0.5" }))
  .setTimeout(60).build();
tx.sign(dist, issuer);
if (!acct.balances.some((b: any) => b.asset_code === "SPKA")) log("trust+mint+offer tx", await submitClassic(tx));

// classic AMM
const lpAsset = new LiquidityPoolAsset(Asset.native(), A, LiquidityPoolFeeV18);
const poolId = Buffer.from(getLiquidityPoolId("constant_product", lpAsset.getLiquidityPoolParameters())).toString("hex");
acct = await horizon.loadAccount(dist.publicKey());
tx = builder(acct).addOperation(Operation.changeTrust({ asset: lpAsset }))
  .addOperation(Operation.liquidityPoolDeposit({ liquidityPoolId: poolId, maxAmountA: "100", maxAmountB: "200", minPrice: "0.4", maxPrice: "0.6" }))
  .setTimeout(60).build();
tx.sign(dist);
log("amm deposit tx", await submitClassic(tx));
log("amm pool id", poolId);

// SAC deploy (permissionless: anyone can deploy the SAC for any classic asset)
acct = await soroban.getAccount(dist.publicKey());
const sacTx = builder(acct, "1000000").addOperation(Operation.createStellarAssetContract({ asset: A })).setTimeout(60).build();
const r = await submitSoroban(sacTx, [dist]);
log("SAC deploy tx", r.hash);
log("SAC contract", A.contractId("Test SDF Network ; September 2015"));
