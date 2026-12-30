import { describe, it, expect } from "vitest";
import { converge } from "../src/engine.js";
import type { Action } from "../src/types.js";

const act = (n: number): Action => ({ kind: "fund", account: `G${n}` });
const planOf = (actions: Action[]) => ({ plan: { actions, warnings: [] }, lines: actions.map((a) => (a as any).account) });

describe("converge", () => {
  it("keeps applying until a plan is empty, e.g. a TTL that only shows up two passes later", async () => {
    const plans = [[act(1), act(2)], [act(3)], [act(4)], []];
    let i = 0;
    const ran: string[][] = [];
    const r = await converge(async () => planOf(plans[i++]), async (a) => { ran.push(a.map((x: any) => x.account)); return a; });
    expect(ran).toEqual([["G1", "G2"], ["G3"], ["G4"]]);
    expect(r.last.plan.actions).toEqual([]);
    expect(r.applied).toEqual(["G1", "G2", "G3", "G4"]);
  });

  it("does nothing on an in-sync chain", async () => {
    let runs = 0;
    const r = await converge(async () => planOf([]), async (a) => { runs++; return a; });
    expect(runs).toBe(0);
    expect(r.txs).toEqual([]);
  });

  it("stops after maxPasses when the chain never settles", async () => {
    let runs = 0;
    const r = await converge(async () => planOf([act(9)]), async (a) => { runs++; return a; }, { maxPasses: 4 });
    expect(runs).toBe(4);
    expect(r.last.plan.actions).toHaveLength(1);
  });
});
