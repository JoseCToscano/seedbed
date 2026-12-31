// pnpm verify [--apply]: the checks a reviewer would run, with one PASS/FAIL summary.
// Offline: tests, typecheck. Read-only testnet: plan on the quickstart example. --apply: apply, then a second apply
// that must print "No changes" (uses friendbot and your .seedbed seed).
import { spawn } from "node:child_process";

const F = "examples/stablecoin-fx.yaml";
const steps: [string, string[], ((out: string) => boolean)?][] = [
  ["tests", ["vitest", "run"]],
  ["typecheck", ["tsc", "-p", "tsconfig.json", "--noEmit"]],
  ["typecheck tests", ["tsc", "-p", "test/tsconfig.json"]],
  ["plan (testnet, read-only)", ["tsx", "src/cli.ts", "plan", "-f", F]],
];
if (process.argv.includes("--apply")) {
  steps.push(["apply (testnet)", ["tsx", "src/cli.ts", "apply", "-f", F]]);
  steps.push(["second apply is a no-op", ["tsx", "src/cli.ts", "apply", "-f", F], (out) => out.includes("No changes.")]);
}
const results: [string, boolean, number][] = [];
for (const [name, cmd, check] of steps) {
  console.log(`\n── ${name}: ${cmd.join(" ")}`);
  const t0 = Date.now();
  // stream the child's output as it arrives (apply takes about a minute) and keep a copy for the check
  let out = "";
  const status = await new Promise<number | null>((done) => {
    const p = spawn("npx", ["--no-install", ...cmd], { stdio: ["ignore", "pipe", "inherit"] });
    p.stdout.on("data", (b: Buffer) => { out += b; process.stdout.write(b); });
    p.on("close", done);
  });
  results.push([name, status === 0 && (check ? check(out) : true), (Date.now() - t0) / 1000]);
}
console.log("\n── summary");
for (const [name, ok, s] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name.padEnd(28)} ${s.toFixed(1)} s`);
const ok = results.every((r) => r[1]);
console.log(ok ? "\nPASS" : "\nFAIL");
process.exitCode = ok ? 0 : 1;
