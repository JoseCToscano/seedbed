import { Keypair } from "@stellar/stellar-sdk";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Accounts are derived from one secret seed: key = sha256(seed | scenario | account).
 * Same seed => same addresses after a testnet reset, so `apply` rebuilds the economy at the same addresses.
 * The seed comes from SEEDBED_SEED (hex, for CI) or `<dir>/seed`, created on first use with mode 0600.
 */
export function loadSeed(dir = ".seedbed"): Buffer {
  const env = process.env.SEEDBED_SEED;
  if (env) {
    if (!/^[0-9a-f]{64}$/i.test(env)) throw new Error("SEEDBED_SEED must be 64 hex chars");
    return Buffer.from(env, "hex");
  }
  const file = join(dir, "seed");
  ensureGitIgnored(dir);
  if (!existsSync(file)) {
    try {
      writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" }); // never overwrite a seed another process just wrote
    } catch (e: any) {
      if (e?.code !== "EEXIST") throw e;
    }
  }
  const hex = readFileSync(file, "utf8").trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error(`${file} is not a 64-hex seed; refusing to derive keys from it`);
  return Buffer.from(hex, "hex");
}

/** Create `dir` with a `.gitignore` of `*`, so the seed and key files in it are never committed, whatever the project's own .gitignore says. */
export function ensureGitIgnored(dir: string): void {
  mkdirSync(dir, { recursive: true });
  try {
    writeFileSync(join(dir, ".gitignore"), "# written by seedbed: the seed and .env files here hold secret keys\n*\n", { flag: "wx" });
  } catch (e: any) {
    if (e?.code !== "EEXIST") throw e;
  }
}

export function deriveKeypair(seed: Buffer, scenario: string, account: string): Keypair {
  return Keypair.fromRawEd25519Seed(createHash("sha256").update(seed).update(`|${scenario}|${account}`).digest());
}
