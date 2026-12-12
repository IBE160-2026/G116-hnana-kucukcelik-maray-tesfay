import { defineConfig } from "vitest/config";
import { loadEnv } from "vite";
import { fileURLToPath } from "node:url";

export default defineConfig(({ mode }) => ({
  resolve: {
    alias: { "@": fileURLToPath(new URL(".", import.meta.url)) },
  },
  test: {
    environment: "node",
    // DOM tests (.tsx) opt in to jsdom per file with
    // `// @vitest-environment jsdom`; the default stays node.
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    // Load .env.local (and friends) into process.env for the tests.
    // The empty prefix loads every variable, not just VITE_*.
    env: loadEnv(mode, process.cwd(), ""),
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
}));
