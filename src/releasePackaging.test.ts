// @vitest-environment node
import { readFileSync } from "node:fs";
import { build } from "esbuild";

it.each([
  ["release", "manifest.json"],
  ["prerelease", "manifest-beta.json"],
])("uses the %s manifest ID as the packaging folder name", (workflow, manifestFile) => {
  const manifest = JSON.parse(readFileSync(new URL(`../${manifestFile}`, import.meta.url), "utf8"));
  const config = readFileSync(new URL(`../.github/workflows/${workflow}.yml`, import.meta.url), "utf8");
  const shared = readFileSync(new URL("../.github/workflows/release-common.yml", import.meta.url), "utf8");

  expect(manifest).toMatchObject({ id: "github-copilot-vault", name: "GitHub Copilot Vault Agent" });
  expect(config).toContain("uses: ./.github/workflows/release-common.yml");
  expect(shared.match(/^\s+PLUGIN_DIR: (\S+)$/m)?.[1]).toBe(manifest.id);
  expect(shared).toContain('cd "$RUNNER_TEMP/$PLUGIN_DIR"');
});

it("retains icon license notices in the minified distributed bundle", async () => {
  const result = await build({
    entryPoints: ["src/icons.ts"], bundle: true, minify: true,
    external: ["obsidian"], legalComments: "inline", write: false,
  });
  const bundle = result.outputFiles[0].text;
  expect(bundle).toContain("Copyright (c) 2026 GitHub Inc.");
  expect(bundle).toContain("Copyright (c) 2023 LobeHub");
  expect(bundle.match(/The above copyright notice and this permission notice shall be included/g)).toHaveLength(2);
});
