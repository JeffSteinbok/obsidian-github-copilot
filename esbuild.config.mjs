import esbuild from "esbuild";
import process from "node:process";
import { builtinModules } from "node:module";
import { readFile } from "node:fs/promises";
import { dirname } from "node:path";

const prod = process.argv[2] === "production";
// Opt-in so release rebuilds from a clean archive stay byte-for-byte identical.
const buildCommit = /^[0-9a-f]{7,40}$/.test(process.env.GCV_BUILD_COMMIT ?? "") ? process.env.GCV_BUILD_COMMIT : undefined;

const context = await esbuild.context({
  banner: {
    js: "/* GitHub Copilot Vault Agent — bundled by esbuild. Source: https://github.com/JeffSteinbok/obsidian-github-copilot */",
  },
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: [
    "obsidian",
    "electron",
    "@codemirror/*",
    "@lezer/*",
    ...builtinModules,
    "node:*",
  ],
  // Obsidian runs plugins as CJS inside Electron's renderer with Node integration.
  platform: "neutral",
  conditions: ["node"],
  mainFields: ["browser", "module", "main"],
  format: "cjs",
  target: "es2018",
  define: {
    "process.env.NODE_ENV": prod ? '"production"' : '"development"',
    __GCV_BUILD_COMMIT__: JSON.stringify(buildCommit ?? ""),
  },
  logLevel: "info",
  sourcemap: prod ? false : "inline",
  minify: prod,
  legalComments: "inline",
  treeShaking: true,
  outfile: "main.js",
  plugins: [{
    name: "embed-sdk-host",
    setup(build) {
      build.onLoad({ filter: /[/\\]SdkBridge\.ts$/ }, async ({ path }) => {
        const { outputFiles, metafile } = await esbuild.build({
          entryPoints: ["src/services/sdkHostEntry.ts"],
          bundle: true,
          platform: "node",
          format: "cjs",
          target: "node20",
          minify: prod,
          // Stdout is reserved for the host protocol.
          banner: { js: 'globalThis.console = new (require("node:console").Console)(process.stderr);' },
          write: false,
          metafile: true,
        });
        return {
          contents: `const GCV_SDK_HOST = ${JSON.stringify(outputFiles[0].text)};\n${await readFile(path, "utf8")}`,
          loader: "ts",
          resolveDir: dirname(path),
          watchFiles: [path, ...Object.keys(metafile.inputs)],
        };
      });
    },
  }],
});

if (prod) {
  await context.rebuild();
  await context.dispose();
} else {
  await context.watch();
}
