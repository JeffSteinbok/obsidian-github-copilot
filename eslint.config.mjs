import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";
import { behaviourRule } from "./scripts/behaviour-inventory.mjs";

export default defineConfig([
  globalIgnores(["**/*.test.ts", "src/__mocks__/"]),
  ...obsidianmd.configs.recommended,
  {
    files: ["**/*.ts"],
    languageOptions: { parserOptions: { projectService: true } },
  },
  {
    files: ["src/**/*.ts"],
    plugins: { local: { rules: { "disclosed-behaviour": behaviourRule } } },
    rules: {
      "local/disclosed-behaviour": "error",
      "obsidianmd/prefer-create-el": "error",
      "no-console": ["error", { allow: ["error"] }],
      // The upstream rule skips owner documents because Document.win is typed
      // as Window, which does not declare Obsidian's global DOM helpers.
      "no-restricted-syntax": [
        "error",
        {
          selector: 'CallExpression[callee.property.name=/^(createElement|createDocumentFragment)$/] > MemberExpression.callee > :matches(Identifier[name="ownerDocument"], MemberExpression[property.name="ownerDocument"]).object',
          message: "Use an Obsidian DOM helper and preserve the destination owner document.",
        },
      ],
    },
  },
  {
    files: ["src/services/logger.ts"],
    rules: {
      "no-console": ["error", { allow: ["error", "warn", "info", "debug"] }],
      "obsidianmd/rule-custom-message": "off",
    },
  },
]);
