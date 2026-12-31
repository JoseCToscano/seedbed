// Prints every address a scenario will use, derived from the seed alone (no network): wallets, SACs and the private
// Blend stack. Compare with the lock file after `apply` to check that deploys land where the seed says.
// Usage: pnpm tsx scripts/predict-addresses.ts examples/lending-demo.yaml
import { loadScenario } from "../src/scenario.js";
import { context } from "../src/engine.js";
import { sacAddress } from "../src/chain.js";

const file = process.argv[2] ?? "seedbed.yaml";
const { resolved: r, scenario: s } = context(loadScenario(file));
const b = r.blend;
console.log(JSON.stringify({
  accounts: r.accounts,
  sacs: Object.fromEntries(Object.entries(s.assets).filter(([, a]) => a.sac).map(([c]) => [c, sacAddress(r.assets[c])])),
  blend: b && { comet: b.comet, emitter: b.emitter, backstop: b.backstop, pool_factory: b.factory, oracle: b.oracle, pools: b.pools },
}, null, 2));
