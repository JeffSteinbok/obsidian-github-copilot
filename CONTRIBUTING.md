# Contributing

Thank you for helping improve GitHub Copilot Vault Agent. For bugs and feature requests, use the repository's [issue templates](https://github.com/JeffSteinbok/obsidian-github-copilot/issues/new/choose); include reproduction steps and relevant redacted logs when applicable. See the [README](README.md#troubleshooting) for how to collect diagnostic logs.

## Development setup

Use Obsidian Desktop, standalone Node.js (22.22.2+ on Node 22, 24.15.0+ on Node 24, 26.0.0+, or a Node 27 alpha), and a separately installed, signed-in [Copilot CLI](https://github.com/github/copilot-cli) available on your PATH. See [Requirements](README.md#requirements) for CLI installation and sign-in. If Obsidian cannot detect the CLI, follow [Copilot CLI not found](README.md#copilot-cli-not-found).

```bash
git clone https://github.com/JeffSteinbok/obsidian-github-copilot.git
cd obsidian-github-copilot
npm ci
npm run lint
npm run typecheck:test
npm run test:coverage
npm run build
```

Use `npm test` for a test run without coverage.

For manual testing, copy the built `main.js`, `manifest.json`, and `styles.css` into `<test-vault>/.obsidian/plugins/github-copilot-vault/`, then enable or reload the plugin in Obsidian. Use a test vault rather than private notes when creating screenshots or sharing examples. `npm run dev` rebuilds `main.js` on source changes.

## Copilot CLI tests

`npm run test:coverage` includes the real SDK and standalone host against a fake stdio CLI. It exercises the handshake, chat, model switching, tool results, permission responses, and failure handling on the Linux, macOS, and Windows CI matrix. The host also replays each committed signed-out handshake transcript. Child-process execution is outside the V8 coverage totals. CI enforces overall and critical-file coverage thresholds.

The blocking handshake job runs on pushes to `main` and pull requests. It starts the SDK-pinned CLI in a temporary home without credentials and checks protocol 4 and signed-out status. With `--compare-pinned`, it also checks the transcript for the exact SDK pin if one exists.

The **Latest Copilot CLI** workflow runs weekly and on manual dispatch. It installs `@github/copilot@latest` and uses `--compare` to show differences from the newest numbered release in `test/fixtures/cli-transcripts`. The comparison ignores CLI version changes, notifications without IDs, and the order of concurrent replies.

If the weekly job fails, reproduce the diff with the reported CLI version and investigate any protocol or authentication changes. For an intentional, compatible change, record a new transcript using the CLI version as the filename. Replace the example path and version below with the installed CLI’s values.

```bash
cli=/path/to/@github/copilot/npm-loader.js
node scripts/check-cli-handshake.mjs "$cli" --compare
node scripts/check-cli-handshake.mjs "$cli" test/fixtures/cli-transcripts/1.2.3.jsonl
node scripts/check-cli-handshake.mjs "$cli" --compare
npm run test:coverage
```

The recorder forwards the CLI traffic and writes only allowlisted method names, synthetic IDs, and selected handshake fields. It replaces other payloads with placeholders. Review recordings for private data before committing. The committed traces end at shutdown because the CLI is signed out. The scripted fake covers the chat and tool flows.

`npm run test:sdk` connects to a signed-in CLI and lists models. Use `npm run test:sdk -- --connectors` to check cloud connector diagnostics. Set `GCV_REQUIRE_FUSION=1` to require Fusion in its catalog. `npm run test:sdk -- --send` asks the model to read a synthetic note from a temporary vault and return its contents. This may use Copilot credits.

## Obsidian smoke tests

After `npm run build`, run `node test/obsidian/run.mjs` for the fake CLI scenarios. To also exercise the real SDK-pinned CLI, pass its npm loader as shown below. On Linux, prefix the last command with `xvfb-run -a` when running without a display.

```bash
version=$(node scripts/check-cli-handshake.mjs --pinned-version)
prefix="$HOME/.local/share/copilot-$version"
npm install --prefix "$prefix" --no-save "@github/copilot@$version"
node test/obsidian/run.mjs "$prefix/node_modules/@github/copilot/npm-loader.js"
```

CI runs both sets of tests on macOS and Linux with the pinned and minimum supported Obsidian versions. The harness caches Obsidian in `~/.cache/obsidian-smoke` and stages the beta release files in a throwaway home with a synthetic vault. The signed-out tests disable the CLI's keyring and give it a private `PATH` containing only a failing `gh` stub so it cannot consult the host's GitHub CLI login.

The real CLI test checks that the CLI is signed out before bypassing the plugin's sign-in check in the test instance. A local model requests a note through Vault chat and returns its contents as Markdown for the UI to render. No Copilot account is needed.

## Pull requests

Describe the change and how you tested it, link related issues, and add focused tests for behavior changes. Run the checks above before submitting. Avoid including private vault contents, credentials, or personal paths in issues, logs, screenshots, and pull requests.

Start a fresh branch from current `main`; never write directly to `main` or use an admin bypass. Do not add commits to a merged PR branch. Before merging, wait for every check on the PR head to finish and pass, including non-required checks such as the macOS Obsidian smoke test. After merging, confirm all checks on `main` pass before reporting completion or releasing.

For pull requests changing only `README.md`, `CONTRIBUTING.md`, or Markdown files
with simple alphanumeric, hyphen, or underscore names under `docs/`, CI checks
local links, anchors, and required privacy disclosures
instead of running builds and end-to-end or desktop smoke tests. Mixed changes,
release inputs, and unknown paths run the full suite. Main pushes always run
the full suite to preserve release verification; manual dispatch also runs the
full suite except for the existing version-only CI shortcut. The required
`gate` reports either path and fails if its expected checks fail or do not run.
The docs checks can be run locally with `node scripts/check-docs.mjs` and
`npx vitest run src/services/errors.test.ts` after `npm ci`.

Maintainers can find the stable and beta release procedures in [RELEASING.md](RELEASING.md).

## Community-directory checks

The Ubuntu CI job runs the official
[Obsidian Workflows action](https://github.com/obsidianmd/obsidian-workflows)
with scanner lint and strict policy enforcement. It validates the manifest and
repository, checks the built bundle, and runs Obsidian's Stylelint and type-aware
ESLint configurations. The hosted community directory also checks published
releases. The separate scanner job uses a fresh dependency install because the Action's
older Obsidian ESLint plugin uses a different API cache format.

Local lint treats warnings as errors and uses Obsidian's recommended type-checked
rules, including `@typescript-eslint/unbound-method`. The local
`prefer-create-el` check also guards owner-document calls because the upstream
rule misses them when `Document.win` is typed as `Window`. Preserve the
destination document when rendering into popouts. The standalone SDK host
imports `node:timers` because it runs under Node.js. With diagnostic logging
enabled, the console receives errors and the opt-in log records the selected
level.

Run the supplemental checks from the repository root:

```bash
node --test scripts/behaviour-inventory.test.mjs
node scripts/check-behaviour.mjs
npm audit --audit-level=none
npm audit --omit=dev --audit-level=moderate
```

The behavior inventory and local ESLint rule share the same TypeScript AST check.
It reports filesystem, child-process, and Electron module loads, clipboard
references, and vault enumeration in the plugin source. Module loaders require
a statically resolvable name. String literals, concatenation, template literals,
and constants are supported. Each allowed file and
category points to its README disclosure. If a change needs an additional
allowance, update the corresponding disclosure and the allowlist together.
The full audit reports development advisories. The production audit gates on
moderate or higher severity.

CI builds the same Git snapshot twice in separate directories, each with a
fresh lockfile install, and compares `main.js` byte-for-byte. To repeat it
locally for a committed revision:

```bash
builds=$(mktemp -d)
bash scripts/build-release-assets.sh HEAD "$builds/first"
bash scripts/build-release-assets.sh HEAD "$builds/second"
cmp "$builds/first/main.js" "$builds/second/main.js"
rm -r "$builds"
```
