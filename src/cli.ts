#!/usr/bin/env node
import { Command } from "commander";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadScenario } from "./scenario.js";
import { checkLock, context as mkContext, planFor, applyFor, destroyFor, doctorFor, readLock, writeEnvFile, EXPLORER } from "./engine.js";
import { formatFindings } from "./doctor.js";
import { ensureGitIgnored } from "./keys.js";

const lockPathFor = (file: string) => join(dirname(file), basename(file).replace(/\.ya?ml$/, "") + ".lock.json");
const program = new Command().name("seedbed").description("Declarative testnet economies for Stellar").version("0.2.0");
const fileOpt = ["-f, --file <path>", "scenario file", "seedbed.yaml"] as const;
program.option("--seed-dir <dir>", "directory holding the seed (default .seedbed, or SEEDBED_SEED)", ".seedbed");
/** Load the scenario and refuse to continue if its lock was built from another seed. */
function context(file: string) {
  const ctx = mkContext(loadScenario(file), program.opts().seedDir);
  checkLock(ctx, lockPathFor(file));
  return ctx;
}

program.command("plan").description("show what apply would change on testnet").option(...fileOpt).action(async (o) => {
  const ctx = context(o.file);
  const { plan, lines } = await planFor(ctx);
  plan.warnings.forEach((w) => console.log(`! ${w}`));
  if (!lines.length) return console.log(`No changes. Testnet matches ${o.file}.`);
  lines.forEach((l) => console.log(l));
  console.log(`\nPlan: ${lines.length} change(s). Run \`seedbed apply -f ${o.file}\` to apply.`);
});

program.command("apply").description("make testnet match the scenario (idempotent)").option(...fileOpt).option("--no-lock", "do not write the lock file").action(async (o) => {
  const ctx = context(o.file);
  const lockPath = o.lock ? lockPathFor(o.file) : null;
  const res = await applyFor(ctx, lockPath, (t) => {
    if (t.kind === "friendbot") return console.log(t.summary[0]);
    const n = t.summary.filter((s) => !s.startsWith(" ")).length;
    console.log(`tx ${t.hash}${t.kind === "classic" ? ` (${n} change${n === 1 ? "" : "s"})` : ""}  ${EXPLORER}/tx/${t.hash}`);
    t.summary.forEach((s) => console.log(`    ${s}`));
  });
  res.warnings.forEach((w) => console.log(`! ${w}`));
  if (!res.applied.length) console.log(`No changes. Testnet matches ${o.file}.`);
  else console.log(`\nApplied ${res.applied.length} change(s) in ${res.txs.filter((t) => t.hash).length} transaction(s).`);
  if (res.remaining.length) { console.log(`Still drifting (${res.remaining.length}):`); res.remaining.forEach((l) => console.log(`  ${l}`)); process.exitCode = 2; }
  if (lockPath) console.log(`Lock: ${lockPath}`);
});

program.command("reset-recover").description("detect a testnet reset and rebuild the scenario at the same addresses").option(...fileOpt).action(async (o) => {
  const ctx = context(o.file);
  const { chain } = await planFor(ctx);
  const missing = Object.entries(ctx.resolved.accounts).filter(([, a]) => !chain.accounts[a]).map(([n]) => n);
  const lock = readLock(lockPathFor(o.file));
  if (!missing.length) console.log("All accounts exist: no reset detected. Applying any drift.");
  else console.log(`${missing.length}/${ctx.scenario.accounts.length} account(s) missing (${missing.join(", ")})${lock ? " although the lock lists them (destroyed, or a testnet reset)." : "."} Rebuilding at the same addresses.`);
  await program.parseAsync(["node", "seedbed", "apply", "-f", o.file]);
});

program.command("import").description("read a mainnet market (read-only) and write a scenario that reproduces its book and AMM shape on testnet")
  .requiredOption("--base <asset>", "XLM, USDC, EURC or CODE:ISSUER (mainnet)").requiredOption("--quote <asset>", "XLM, USDC, EURC or CODE:ISSUER (mainnet)")
  .option("--levels <n>", "levels per side", "10").option("--max-depth <n>", "max base amount per side on testnet").option("--name <name>", "scenario name")
  .option("-o, --out <path>", "output file", "seedbed.yaml").option("--force", "overwrite the output file").action(async (o) => {
    const { readMainnetMarket, resolveMainnetAsset, scenarioFromSnapshot, schemaRefFor } = await import("./importer.js");
    if (existsSync(o.out) && !o.force) { console.error(`${o.out} exists; pass --force to overwrite`); process.exitCode = 1; return; }
    const [base, quote] = [resolveMainnetAsset(o.base), resolveMainnetAsset(o.quote)];
    const snap = await readMainnetMarket(base, quote, Math.max(Number(o.levels), 1));
    const name = o.name ?? `mainnet-${o.base}-${o.quote}`.toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 32);
    const { yaml, scale } = scenarioFromSnapshot(snap, { name, levels: Number(o.levels), maxDepth: o.maxDepth ? Number(o.maxDepth) : undefined, schema: schemaRefFor(o.out) });
    writeFileSync(o.out, yaml);
    console.log(`Read mainnet ${o.base}/${o.quote} at ledger ${snap.ledger} (${snap.closed_at}): ${snap.order_book.asks.length} asks, ${snap.order_book.bids.length} bids${snap.pool ? ", 1 AMM pool" : ""}.`);
    console.log(`Wrote ${o.out} (amounts x${scale.toPrecision(3)}). Next: seedbed apply -f ${o.out}`);
  });

program.command("doctor").description("diagnose the environment: what is broken or about to break (rent, oracle, books, reset) and the fix").option(...fileOpt).action(async (o) => {
  const findings = await doctorFor(mkContext(loadScenario(o.file), program.opts().seedDir), lockPathFor(o.file));
  formatFindings(findings).forEach((l) => console.log(l));
  if (findings.some((f) => f.level === "error")) process.exitCode = 1;
});

program.command("destroy").description("cancel offers, withdraw pools, return assets, drop trustlines and merge accounts into the first one").option(...fileOpt).option("--yes", "skip the confirmation hint").action(async (o) => {
  if (!o.yes) { console.error("This tears down the scenario's accounts on testnet. Re-run with --yes."); process.exitCode = 1; return; }
  const ctx = context(o.file);
  const txs = await destroyFor(ctx, (t) => { console.log(`tx ${t.hash}  ${EXPLORER}/tx/${t.hash}`); t.summary.forEach((s) => console.log(`    ${s}`)); });
  console.log(txs.length ? `Destroyed in ${txs.length} transaction(s). Contracts (SACs, pairs) cannot be deleted and will expire.` : "Nothing to destroy.");
});

program.command("addresses").description("print public addresses and contract ids from the lock file").option(...fileOpt).action((o) => {
  const lock = readLock(lockPathFor(o.file));
  if (!lock) { console.error(`No lock file next to ${o.file}; run apply first.`); process.exitCode = 1; return; }
  const { last_apply, ...rest } = lock;
  console.log(JSON.stringify(rest, null, 2));
});

program.command("env").description("write account secrets to .seedbed/<name>.env for your tests (never printed; .seedbed/ is git-ignored)").option(...fileOpt).option("-o, --out <path>", "output file").action((o) => {
  const ctx = context(o.file);
  if (!o.out) ensureGitIgnored(".seedbed");
  const out = o.out ?? join(".seedbed", `${ctx.scenario.name}.env`);
  console.log(`Wrote ${ctx.scenario.accounts.length} keypair(s) to ${writeEnvFile(ctx, out)} (mode 600).${o.out ? " Keep it out of git." : " .seedbed/ is git-ignored."}`);
});

program.command("init").description("write a starter seedbed.yaml").action(() => {
  if (existsSync("seedbed.yaml")) { console.error("seedbed.yaml already exists"); process.exitCode = 1; return; }
  const example = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "examples", "stablecoin-fx.yaml"), "utf8");
  writeFileSync("seedbed.yaml", example.replace("../schema/seedbed.schema.json", "https://raw.githubusercontent.com/JoseCToscano/seedbed/main/schema/seedbed.schema.json"));
  console.log("Wrote seedbed.yaml. Next: seedbed plan");
});

program.parseAsync().catch((e) => { console.error(`error: ${e?.message ?? e}`); process.exitCode = 1; });
