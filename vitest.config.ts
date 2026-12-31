import { defineConfig } from "vitest/config";
// examples/consumer-app has its own tests that need a live testnet environment; they run in their own workflow.
export default defineConfig({ test: { exclude: ["examples/**", "node_modules/**", "dist/**"], setupFiles: ["test/setup.ts"] } });
