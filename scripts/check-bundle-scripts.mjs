import { readFile } from "node:fs/promises";

const path = process.argv[2] ?? "main.js";
const bundle = await readFile(path, "utf8");
const scriptPatterns = [
  /\bcreateElement\s*\(\s*\\?["'`]script\\?["'`]/i,
  /\bcreateElementNS\s*\([^,]*,\s*\\?["'`]script\\?["'`]/i,
  /<script\b/i,
];

const matches = scriptPatterns.filter((pattern) => pattern.test(bundle));
if (matches.length) {
  console.error(`${path} contains runtime script-element creation matching ${matches.join(", ")}.`);
  process.exitCode = 1;
} else {
  console.log(`${path} passed the script-element check.`);
}
