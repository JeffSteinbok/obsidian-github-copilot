import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    globals: true,
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/__mocks__/setup.ts"],
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: ["src/**/*.test.{ts,tsx}", "src/__mocks__/**"],
      reporter: ["text", "json-summary"],
      thresholds: {
        statements: 64,
        branches: 57,
        functions: 63,
        lines: 68,
        "src/services/CopilotService.ts": { lines: 75, branches: 55 },
        "src/tools/vaultTools.ts": { lines: 80, branches: 65 },
      },
    },
  },
  resolve: {
    alias: {
      obsidian: fileURLToPath(new URL("./src/__mocks__/obsidian.ts", import.meta.url)),
      "@microsoft/copilot-sdk": fileURLToPath(new URL("./src/__mocks__/copilot-sdk.ts", import.meta.url)),
    },
  },
});
