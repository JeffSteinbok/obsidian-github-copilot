import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    globals: true,
    environment: "jsdom",
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["src/__mocks__/setup.ts"],
  },
  resolve: {
    alias: {
      obsidian: fileURLToPath(new URL("./src/__mocks__/obsidian.ts", import.meta.url)),
      "@microsoft/copilot-sdk": fileURLToPath(new URL("./src/__mocks__/copilot-sdk.ts", import.meta.url)),
    },
  },
});
