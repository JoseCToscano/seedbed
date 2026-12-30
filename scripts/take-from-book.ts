// Demo: the scenario's trader market-sells into the maker's bids, so the next `seedbed apply` refills the book.
// Usage: pnpm tsx scripts/take-from-book.ts examples/stablecoin-fx.yaml EURC/USDC 500
import { Operation } from "@stellar/stellar-sdk";
import { loadScenario } from "../src/scenario.js";
import { context } from "../src/engine.js";
import { builder, sourceAccount, submitClassic } from "../src/net.js";
import { toAsset } from "../src/planner.js";

const [file = "examples/stablecoin-fx.yaml", pair = "EURC/USDC", amount = "500"] = process.argv.slice(2);
const ctx = context(loadScenario(file));
const trader = ctx.keys.get(ctx.resolved.accounts.trader)!;
const [base, quote] = pair.split("/").map((c) => toAsset(ctx.resolved.assets[c]));
const tx = builder(await sourceAccount(trader.publicKey()))
  // sell base at any price down to 1% under mid: crosses the best bids
  .addOperation(Operation.pathPaymentStrictSend({ sendAsset: base, sendAmount: amount, destination: trader.publicKey(), destAsset: quote, destMin: "0.0000001" }))
  .setTimeout(60).build();
tx.sign(trader);
const hash = await submitClassic(tx);
console.log(`trader sold ${amount} ${pair.split("/")[0]} into the book: https://stellar.expert/explorer/testnet/tx/${hash}`);
