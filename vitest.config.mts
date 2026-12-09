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
        statements: 92,
        branches: 86,
        functions: 91,
        lines: 95,
        "src/services/CopilotService.ts": { lines: 96, branches: 86 },
        "src/tools/vaultTools.ts": { lines: 99, branches: 91 },
        "src/services/SdkBridge.ts": { lines: 94, branches: 80 },
        "src/services/jsonLines.ts": { lines: 99, branches: 99 },
        "src/services/sdkHost.ts": { lines: 83, branches: 69 },
        "src/components/Markdown.tsx": { lines: 99, branches: 80 },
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
