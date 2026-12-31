import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadSeed, ensureGitIgnored } from "../src/keys.js";
import { execFileSync } from "node:child_process";
import { context, checkLock, writeEnvFile } from "../src/engine.js";
import { parseScenario } from "../src/scenario.js";

const sc = parseScenario("version: 1\nname: s\naccounts: [a, b]\n");
afterEach(() => { delete process.env.SEEDBED_SEED; });

describe("seed safety", () => {
  it("creates a 64-hex seed once and reuses it", () => {
    const d = mkdtempSync(join(tmpdir(), "sb-"));
    expect(loadSeed(d).equals(loadSeed(d))).toBe(true);
    expect(loadSeed(d)).toHaveLength(32);
  });
  it("refuses an empty or corrupt seed file instead of deriving guessable keys", () => {
    const d = mkdtempSync(join(tmpdir(), "sb-"));
    writeFileSync(join(d, "seed"), "");
    expect(() => loadSeed(d)).toThrow(/not a 64-hex seed/);
  });
  it("refuses a lock built from another seed", () => {
    const lockDir = mkdtempSync(join(tmpdir(), "sb-"));
    const lock = join(lockDir, "s.lock.json");
    const a = context(sc, mkdtempSync(join(tmpdir(), "sb-")));
    writeFileSync(lock, JSON.stringify({ scenario: "s", accounts: a.resolved.accounts }));
    expect(() => checkLock(a, lock)).not.toThrow();
    const b = context(sc, mkdtempSync(join(tmpdir(), "sb-")));
    expect(() => checkLock(b, lock)).toThrow(/not the one that built it/);
  });
});

describe("blend admin", () => {
  it("must be the USDC issuer", () => {
    expect(() => parseScenario(`version: 1\nname: x\naccounts: [admin, issuer]\nassets:\n  USDC: { issuer: issuer, sac: true }\nblend:\n  prices: { USDC: 1 }\n  pools: [{ name: p, reserves: [{ asset: USDC }] }]\n`)).toThrow(/must be the USDC issuer/);
  });
});

describe("secrets stay out of git in any project", () => {
  const staged = (d: string) => {
    execFileSync("git", ["init", "-q"], { cwd: d });
    execFileSync("git", ["add", "-A"], { cwd: d });
    return execFileSync("git", ["diff", "--cached", "--name-only"], { cwd: d, encoding: "utf8" }).trim();
  };
  it("a fresh project stages neither the seed nor the keys .env", () => {
    const d = mkdtempSync(join(tmpdir(), "sb-git-"));
    const dir = join(d, ".seedbed");
    writeEnvFile(context(sc, dir), join(dir, "s.env"));
    writeFileSync(join(d, "seedbed.yaml"), "x");
    expect(staged(d)).toBe("seedbed.yaml");
  });
  it("also when the seed comes from SEEDBED_SEED and only the .env is written", () => {
    process.env.SEEDBED_SEED = "ab".repeat(32);
    const d = mkdtempSync(join(tmpdir(), "sb-git-"));
    const dir = join(d, ".seedbed");
    ensureGitIgnored(dir);
    writeEnvFile(context(sc, dir), join(dir, "s.env"));
    expect(staged(d)).toBe("");
  });
});
