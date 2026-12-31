// The app's own tests, against a real testnet environment that seedbed grew from ../seedbed.yaml.
// Addresses come from the lock file; keys from the file `seedbed env` writes. Nothing here is mocked.
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { Asset, Keypair } from "@stellar/stellar-sdk";
import { quoteXlmToUsdc, swapXlmToUsdc, payUsdc, usdcBalance } from "../src/shop.js";

const lock = JSON.parse(readFileSync(process.env.SEEDBED_LOCK ?? "examples/consumer-app/seedbed.lock.json", "utf8"));
const env = Object.fromEntries(readFileSync(process.env.SEEDBED_ENV_FILE ?? ".seedbed/consumer-app.env", "utf8")
  .trim().split("\n").map((l) => l.split("=") as [string, string]));
const alice = Keypair.fromSecret(env.SEEDBED_ALICE_SECRET);
const usdc = new Asset("USDC", lock.assets.USDC.issuer);

describe("shop on a seedbed environment", () => {
  it("quotes and swaps 50 XLM into USDC inside the book's bid range", async () => {
    const quote = await quoteXlmToUsdc(usdc, "50");
    expect(quote).toBeGreaterThan(50 * 0.119); // the book's bids sit at 0.11982, 0.11964, 0.11946 USDC
    expect(quote).toBeLessThan(50 * 0.12);
    const before = await usdcBalance(alice.publicKey(), usdc);
    await swapXlmToUsdc(alice, usdc, "50", (quote * 0.99).toFixed(7));
    const got = (await usdcBalance(alice.publicKey(), usdc)) - before;
    expect(got).toBeGreaterThanOrEqual(quote * 0.99);
  }, 60_000);

  it("pays the shop 25 USDC", async () => {
    const before = await usdcBalance(lock.accounts.shop, usdc);
    await payUsdc(alice, usdc, lock.accounts.shop, "25");
    expect((await usdcBalance(lock.accounts.shop, usdc)) - before).toBeCloseTo(25, 7);
  }, 60_000);
});
