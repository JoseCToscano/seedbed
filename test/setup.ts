// Fault-injection tests make seedbed retry on purpose; keep its "seedbed: retrying …" stderr notes out of test output.
import { beforeEach, vi } from "vitest";

const write = process.stderr.write.bind(process.stderr) as (...a: unknown[]) => boolean;
beforeEach(() => {
  vi.spyOn(process.stderr, "write").mockImplementation(((c: unknown, ...a: unknown[]) => (String(c).startsWith("seedbed: ") ? true : write(c, ...a))) as any);
});
