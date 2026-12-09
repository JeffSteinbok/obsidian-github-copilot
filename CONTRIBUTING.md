# Contributing

Thank you for helping improve GitHub Copilot Vault Agent. For bugs and feature requests, use the repository's [issue templates](https://github.com/JeffSteinbok/obsidian-github-copilot/issues/new/choose); include reproduction steps and relevant redacted logs when applicable. See the [README](README.md#troubleshooting) for how to collect diagnostic logs.

## Development setup

Use Obsidian Desktop, standalone Node.js (22.22.2+ on Node 22, 24.15.0+ on Node 24, or 26.0.0+), and a separately installed, signed-in [Copilot CLI](https://github.com/github/copilot-cli) available on your PATH. See the [installation instructions](README.md#install) for CLI detection and configuration.

```bash
git clone https://github.com/JeffSteinbok/obsidian-github-copilot.git
cd obsidian-github-copilot
npm ci
npm run lint
npm run test:coverage
npm run build
```

For manual testing, copy the built `main.js`, `manifest.json`, and `styles.css` into the plugin directory of a test vault, then enable or reload the plugin in Obsidian. Use a test vault rather than private notes when creating screenshots or sharing examples. `npm run dev` rebuilds `main.js` on source changes.

`npm run test:sdk` optionally exercises a signed-in CLI; `npm run test:sdk -- --send` also sends a synthetic prompt and may use Copilot credits.

Coverage includes all production source files, including untested files. The SDK host is also exercised in a child-process integration test with a mock SDK, but its child-process execution is not reflected in the V8 coverage percentages. CI enforces overall and critical-file coverage thresholds.

## Pull requests

Describe the change and how you tested it, link related issues, and add focused tests for behavior changes. Run the checks above before submitting. Avoid including private vault contents, credentials, or personal paths in issues, logs, screenshots, and pull requests.

Maintainers can find the stable and beta release procedures in [RELEASING.md](RELEASING.md).
