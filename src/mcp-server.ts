// MCP server: the same plan/apply operations as the CLI, as tools. Returns public addresses only; secrets stay on disk.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import { stringify } from "yaml";
import { parseScenario, loadScenario, type Scenario } from "./scenario.js";
import { context, planFor, applyFor, doctorFor, readLock, writeEnvFile } from "./engine.js";
import { ensureGitIgnored } from "./keys.js";
import { marketScenario, walletsScenario, lendingScenario } from "./quick.js";

const EXAMPLES = join(dirname(fileURLToPath(import.meta.url)), "..", "examples");

export function createServer(home = process.env.SEEDBED_HOME ?? ".seedbed"): McpServer {
  const HOME = resolvePath(home);
  const SCENARIOS = join(HOME, "scenarios");
  ensureGitIgnored(HOME); // write_env puts key files here
  mkdirSync(SCENARIOS, { recursive: true });

  const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
  const fail = (e: unknown) => ({ isError: true, content: [{ type: "text" as const, text: String((e as Error)?.message ?? e) }] });

  function save(s: Scenario): string {
    const file = join(SCENARIOS, `${s.name}.yaml`);
    writeFileSync(file, stringify(s));
    return file;
  }
  const lockOf = (file: string) => file.replace(/\.ya?ml$/, ".lock.json");

  /** A scenario comes from inline YAML, a saved name, or an example name. */
  function scenarioFrom(a: { yaml?: string; name?: string }): { s: Scenario; file: string } {
    if (a.name !== undefined && !/^[a-z][a-z0-9_-]{0,31}$/.test(a.name)) throw new Error("name must be lowercase letters, digits, - or _ (max 32)");
    if (a.yaml) { const s = parseScenario(a.yaml); return { s, file: save(s) }; }
    if (a.name) {
      for (const dir of [SCENARIOS, EXAMPLES]) {
        const file = join(dir, `${a.name}.yaml`);
        try { return { s: loadScenario(file), file: dir === SCENARIOS ? file : save(loadScenario(file)) }; } catch (e: any) { if (e?.code !== "ENOENT") throw e; }
      }
      throw new Error(`no scenario named "${a.name}" (see seedbed_list_scenarios)`);
    }
    throw new Error("pass either yaml or name");
  }

  /** Long applies (a Blend stack takes ~2 min) report each transaction as an MCP progress notification. */
  type Extra = { _meta?: { progressToken?: string | number }; sendNotification: (n: any) => Promise<void> };
  async function apply(s: Scenario, file: string, extra?: Extra) {
    let n = 0;
    const token = extra?._meta?.progressToken;
    const onTx = (t: { hash: string; summary: string[] }) => {
      if (token === undefined) return;
      void extra!.sendNotification({ method: "notifications/progress", params: { progressToken: token, progress: ++n, message: `${t.summary[t.summary.length - 1]?.trim()} ${t.hash}`.trim() } }).catch(() => {});
    };
    const res = await applyFor(context(s, HOME), lockOf(file), onTx);
    const { last_apply, ...addresses } = res.lock;
    return {
      applied: res.applied,
      transactions: res.txs.filter((t) => t.hash).map((t) => `https://stellar.expert/explorer/testnet/tx/${t.hash}`),
      warnings: res.warnings,
      still_drifting: res.remaining,
      addresses,
      secrets: `not returned; run seedbed_write_env to write them to a local file`,
    };
  }

  const server = new McpServer({ name: "seedbed", version: "0.2.0" });
  const ref = { yaml: z.string().optional().describe("full seedbed.yaml scenario text"), name: z.string().optional().describe("name of a saved scenario or example") };

  server.registerTool("seedbed_list_scenarios", {
    description: "List saved scenarios and bundled examples (stablecoin FX book, lending demo, agent payments).",
    inputSchema: {},
  }, async () => {
    const names = (d: string) => readdirSync(d).filter((f) => /\.ya?ml$/.test(f)).map((f) => f.replace(/\.ya?ml$/, ""));
    return text({ saved: names(SCENARIOS), examples: names(EXAMPLES), example_yaml: Object.fromEntries(names(EXAMPLES).map((n) => [n, readFileSync(join(EXAMPLES, `${n}.yaml`), "utf8")])) });
  });

  server.registerTool("seedbed_plan", {
    description: "Diff a scenario against Stellar testnet and list the changes apply would make. Read-only.",
    inputSchema: ref,
    annotations: { readOnlyHint: true },
  }, async (a) => {
    try {
      const { s } = scenarioFrom(a);
      const { plan, lines } = await planFor(context(s, HOME));
      return text({ scenario: s.name, changes: lines, warnings: plan.warnings, in_sync: lines.length === 0 });
    } catch (e) { return fail(e); }
  });

  server.registerTool("seedbed_import_market", {
    description: "Copy the shape of a real Stellar MAINNET market onto testnet: reads the SDEX order book (and classic AMM pool) for a pair read-only from public mainnet Horizon, and saves a scenario with the same price levels and depth profile (scaled) using look-alike assets. Returns the YAML; run seedbed_apply with the returned name to build it.",
    inputSchema: {
      base: z.string().describe("XLM, USDC, EURC or CODE:ISSUER on mainnet"),
      quote: z.string().describe("XLM, USDC, EURC or CODE:ISSUER on mainnet"),
      levels: z.number().int().min(1).max(50).optional().describe("levels per side (default 10)"),
      max_depth: z.number().positive().optional().describe("max base amount per side on testnet"),
      name: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/).optional(),
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  }, async (a) => {
    try {
      const { readMainnetMarket, resolveMainnetAsset, scenarioFromSnapshot } = await import("./importer.js");
      const snap = await readMainnetMarket(resolveMainnetAsset(a.base), resolveMainnetAsset(a.quote), a.levels ?? 10);
      const name = a.name ?? `mainnet-${a.base}-${a.quote}`.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 32);
      const out = join(SCENARIOS, `${name}.yaml`);
      // no editor $schema modeline: these files live in SEEDBED_HOME, away from any checkout
      const { scenario, yaml } = scenarioFromSnapshot(snap, { name, levels: a.levels, maxDepth: a.max_depth });
      writeFileSync(out, yaml);
      return text({ name: scenario.name, mainnet_ledger: snap.ledger, read_at: snap.closed_at, yaml, next: `seedbed_apply with name "${scenario.name}"` });
    } catch (e) { return fail(e); }
  });

  server.registerTool("seedbed_doctor", {
    description: "Diagnose a scenario's testnet environment: missing accounts (testnet reset), archived or expiring contracts, stale Blend oracle prices, inactive pools, missing book levels, short balances. Each finding names the fix. Read-only.",
    inputSchema: ref,
    annotations: { readOnlyHint: true },
  }, async (a) => {
    try {
      const { s, file } = scenarioFrom(a);
      const findings = await doctorFor(context(s, HOME), lockOf(file));
      return text({ scenario: s.name, healthy: !findings.some((f) => f.level !== "ok"), findings });
    } catch (e) { return fail(e); }
  });

  server.registerTool("seedbed_apply", {
    description: "Make Stellar testnet match a scenario: fund wallets, issue assets, deploy SACs, place order books, seed AMM and Soroswap pools. Idempotent: a second call is a no-op. Returns addresses and explorer links.",
    inputSchema: ref,
    annotations: { idempotentHint: true, openWorldHint: true },
  }, async (a, extra) => { try { const { s, file } = scenarioFrom(a); return text(await apply(s, file, extra)); } catch (e) { return fail(e); } });

  server.registerTool("seedbed_market", {
    description: "One-shot market: e.g. 'EURC/USDC at 1.08 with 10k depth'. Issues the non-XLM assets (your own testnet issuer), funds issuer/maker/trader, places a laddered order book around mid and optionally seeds a classic AMM pool and a Soroswap pair. Returns addresses.",
    inputSchema: {
      base: z.string().describe("base asset code, e.g. EURC or XLM"),
      quote: z.string().describe("quote asset code, e.g. USDC"),
      mid: z.number().positive().describe("mid price in quote per base"),
      depth: z.number().positive().describe("base amount per side of the book"),
      spread_bps: z.number().positive().optional(),
      levels: z.number().int().min(1).max(50).optional(),
      amm: z.boolean().optional().describe("also seed a classic AMM pool"),
      soroswap: z.boolean().optional().describe("also seed a Soroswap pair"),
      trader_balance: z.number().nonnegative().optional().describe("amount of each issued asset for the trader wallet"),
      name: z.string().optional(),
    },
    annotations: { idempotentHint: true, openWorldHint: true },
  }, async (a, extra) => { try { const s = marketScenario(a); return text(await apply(s, save(s), extra)); } catch (e) { return fail(e); } });

  server.registerTool("seedbed_wallets", {
    description: "Funded test wallets (e.g. payer and payee) holding an issued asset with its SAC deployed, for payment or agent tests.",
    inputSchema: {
      asset: z.string().describe("asset code to issue, or XLM for XLM-only wallets"),
      wallets: z.record(z.string(), z.number().nonnegative()).describe("wallet name -> balance of the asset, e.g. {payer: 100, payee: 0}"),
      name: z.string().optional(),
    },
    annotations: { idempotentHint: true, openWorldHint: true },
  }, async (a, extra) => { try { const s = walletsScenario(a); return text(await apply(s, save(s), extra)); } catch (e) { return fail(e); } });

  server.registerTool("seedbed_lending_pool", {
    description: "An ACTIVE Blend v2 lending pool on testnet: deploys a private Blend stack (comet BLND:USDC backstop, emitter, backstop, pool factory, mock oracle) from Blend's testnet wasm, adds USDC and a collateral reserve, then has a lender supply and a borrower post collateral and borrow. Takes ~2 minutes the first time. Returns addresses.",
    inputSchema: {
      collateral: z.string().describe("collateral asset code, e.g. XLM or BTC (non-XLM codes are issued)"),
      prices: z.record(z.string(), z.number().positive()).describe("USD prices, e.g. {USDC: 1, XLM: 0.12}"),
      supply: z.number().positive().describe("USDC the lender supplies"),
      collateral_amount: z.number().positive().describe("collateral the borrower posts"),
      borrow: z.number().nonnegative().describe("USDC the borrower borrows (max 95% of supply)"),
      name: z.string().optional(),
    },
    annotations: { idempotentHint: true, openWorldHint: true },
  }, async (a, extra) => { try { const s = lendingScenario({ ...a, debt: "USDC" }); return text(await apply(s, save(s), extra)); } catch (e) { return fail(e); } });

  server.registerTool("seedbed_addresses", {
    description: "Addresses and contract ids from a scenario's lock file (after apply).",
    inputSchema: { name: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/) },
    annotations: { readOnlyHint: true },
  }, async ({ name }) => {
    const lock = readLock(join(SCENARIOS, `${name}.lock.json`));
    return lock ? text(lock) : fail(`no lock for "${name}"; apply it first`);
  });

  server.registerTool("seedbed_write_env", {
    description: "Write the scenario's account keypairs to a local .env file (mode 600) for test code. Returns only the file path, never the secrets.",
    inputSchema: { name: z.string().regex(/^[a-z][a-z0-9_-]{0,31}$/) },
  }, async ({ name }) => {
    try { const { s } = scenarioFrom({ name }); return text({ path: writeEnvFile(context(s, HOME), join(HOME, `${s.name}.env`)) }); } catch (e) { return fail(e); }
  });

  return server;
}
