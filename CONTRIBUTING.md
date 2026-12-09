# Contributing

Thank you for helping improve GitHub Copilot Vault Agent. For bugs and feature requests, use the repository's [issue templates](https://github.com/JeffSteinbok/obsidian-github-copilot/issues/new/choose); include reproduction steps and relevant redacted logs when applicable. See the [README](README.md#troubleshooting) for how to collect diagnostic logs.

## Development setup

Use Obsidian Desktop, standalone Node.js (22.22.2+ on Node 22, 24.15.0+ on Node 24, or 26.0.0+), and a separately installed, signed-in [Copilot CLI](https://github.com/github/copilot-cli) available on your PATH. See the [installation instructions](README.md#install) for CLI detection and configuration.

```bash
git clone https://github.com/JeffSteinbok/obsidian-github-copilot.git
cd obsidian-github-copilot
npm ci
npm run lint
npm run typecheck:test
npm run test:coverage
npm run build
```

For manual testing, copy the built `main.js`, `manifest.json`, and `styles.css` into the plugin directory of a test vault, then enable or reload the plugin in Obsidian. Use a test vault rather than private notes when creating screenshots or sharing examples. `npm run dev` rebuilds `main.js` on source changes.

## Copilot CLI tests

`npm run test:coverage` includes the real SDK and standalone host against a fake stdio CLI. It exercises the handshake, chat, model switching, tool results, permission responses, and failure handling on the Linux, macOS, and Windows CI matrix. The host also replays each committed signed-out handshake transcript. Child-process execution is outside the V8 coverage totals. CI enforces overall and critical-file coverage thresholds.

The non-blocking pull-request handshake job checks the SDK-pinned CLI in an empty home without credentials. Locally, both CLI 1.0.121 (the SDK pin at recording time) and 1.0.123 negotiated protocol 4 and reported signed out. To check a CLI installed from npm, pass its `npm-loader.js` path to `node scripts/check-cli-handshake.mjs`. To record the same check, add a new output path:

```bash
node scripts/check-cli-handshake.mjs /path/to/@github/copilot/npm-loader.js test/fixtures/cli-transcripts/1.2.3.jsonl
```

The recorder forwards the CLI traffic and writes only allowlisted method names, synthetic IDs, and selected handshake fields. It replaces other payloads with placeholders. Review recordings for private data before committing. The committed traces end at shutdown because the CLI is signed out. The scripted fake covers the chat and tool flows.

`npm run test:sdk` connects to a signed-in CLI. Set `GCV_REQUIRE_FUSION=1` to require Fusion in its catalog. `npm run test:sdk -- --send` asks the model to read a synthetic note from a temporary vault and return its contents. This may use Copilot credits.

## Pull requests

Describe the change and how you tested it, link related issues, and add focused tests for behavior changes. Run the checks above before submitting. Avoid including private vault contents, credentials, or personal paths in issues, logs, screenshots, and pull requests.

Maintainers can find the stable and beta release procedures in [RELEASING.md](RELEASING.md).
