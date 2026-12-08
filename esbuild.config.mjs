import esbuild from "esbuild";
import process from "node:process";
import builtins from "builtin-modules";

const prod = process.argv[2] === "production";

const context = await esbuild.context({
  banner: {
    js: "/* GitHub Copilot Vault — bundled by esbuild. Source: https://github.com/JeffSteinbok/obsidian-github-copilot */",
  },
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/*",
    "@lezer/*",
    ...builtins,
    ...builtins.map((m) => `node:${m}`),
  ],
  // Obsidian runs plugins as CJS inside Electron's renderer with Node integration.
  // "neutral" + the node condition picks the SDK's Node build without browser shims.
  platform: "neutral",
  conditions: ["node"],
  mainFields: ["browser", "module", "main"],
  format: "cjs",
  target: "es2018",
  define: { "process.env.NODE_ENV": prod ? '"production"' : '"development"' },
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  minify: prod,
  treeShaking: true,
  outfile: "main.js",
});

if (prod) {
  await context.rebuild();
  await context.dispose();
} else {
  await context.watch();
}
