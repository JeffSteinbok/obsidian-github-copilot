import { defineConfig, globalIgnores } from "eslint/config";
import obsidianmd from "eslint-plugin-obsidianmd";
import { behaviourRule } from "./scripts/behaviour-inventory.mjs";

export default defineConfig([
  globalIgnores(["**/*.test.ts", "**/*.test.tsx", "src/__mocks__/"]),
  ...obsidianmd.configs.recommended,
  {
    files: ["**/*.ts", "**/*.tsx"],
    languageOptions: { parserOptions: { projectService: true } },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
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
]);
