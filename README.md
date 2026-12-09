# GitHub Copilot

**This is an unofficial community plugin. It is not affiliated with or endorsed by GitHub or GitHub Copilot.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Obsidian Desktop: 1.15.1+](https://img.shields.io/badge/Obsidian%20Desktop-1.15.1%2B-purple)](#requirements)
[![CI](https://github.com/JeffSteinbok/obsidian-github-copilot/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JeffSteinbok/obsidian-github-copilot/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/JeffSteinbok/obsidian-github-copilot)](https://github.com/JeffSteinbok/obsidian-github-copilot/releases/latest)

A GitHub Copilot chat sidebar for [Obsidian](https://obsidian.md), built on the official
[GitHub Copilot SDK](https://github.com/github/copilot-sdk) and your local Copilot CLI.

**Tested on macOS only so far.**

![GitHub Copilot chat pane in Obsidian](docs/images/copilot-pane.png)

## Features

- **Copilot Fusion** — pick Fusion Standard, High or Max (plus Auto and every model your plan allows) from the model picker.
- **Agent chat** — Copilot can read, search, create and edit Markdown notes. Changes require approval by default.
- **Vault-native tools** — search by title, heading, tag, alias or content; read, list, create, edit and append through Obsidian's vault API. Vault tools don't access hidden, linked or configuration files.
- **Inline approvals** — permission requests appear in the chat thread. Enable **Allow note changes without approval** in plugin settings to skip prompts when Copilot creates, edits or appends to Markdown notes through Obsidian. Raw file writes, shell commands and other tools still ask.
- **Streaming** markdown with wikilinks, collapsible reasoning and tool calls, copy and insert-into-note.
- **Your Copilot setup** — optionally loads your `~/.copilot` MCP servers, skills and agents.

## Requirements

- Obsidian 1.15.1 or later on desktop. Obsidian Mobile is not supported.
- A current standalone [Node.js LTS](https://nodejs.org/) release. If auto-detection fails, set **Settings → GitHub Copilot → Node.js path**, then click **Reconnect**.
- [GitHub Copilot CLI](https://github.com/github/copilot-cli) installed separately and signed in (`copilot` then `/login`). Make sure `copilot` is available on your PATH before installing the plugin.
- On Windows, use the native `copilot.exe`, not a `copilot.cmd` shim.

## Install

1. Install the [Copilot CLI](https://github.com/github/copilot-cli), make sure `copilot` runs from your PATH, and sign in with `/login`. Install standalone Node.js as described above.
2. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/JeffSteinbok/obsidian-github-copilot/releases/latest).
3. Copy them into `<vault>/.obsidian/plugins/github-copilot-vault/`, then enable **GitHub Copilot** under Obsidian's Community plugins.
4. Open the Copilot sidebar. If the CLI is not detected, set its full executable path under **Settings → GitHub Copilot → Copilot CLI path** and click **Reconnect**. The plugin also checks common installation directories; desktop apps can inherit a different PATH from your terminal.

When upgrading, back up the plugin folder first and replace only those three files. Leave `data.json` in place to keep your settings.

## Development

```bash
git clone https://github.com/JeffSteinbok/obsidian-github-copilot.git
cd obsidian-github-copilot
npm ci
npm run lint
npm test
npm run test:coverage    # full source coverage and regression thresholds
npm run build
npm run test:sdk          # optional: real signed-in CLI, connects and lists models
npm run test:sdk -- --send # also sends one synthetic prompt; may use Copilot credits
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for development and contribution guidance.

## Troubleshooting

1. Set **Diagnostic log level** to **Debug** in **Settings → GitHub Copilot**, then reproduce the problem.
2. Open the local log folder shown beside the setting and inspect `copilot.log` (or `copilot.previous.log` for rotated entries). On macOS the folder is `~/Library/Logs/GitHub Copilot for Obsidian/`. Entries also appear in Obsidian's developer console.
3. Include relevant entries with a bug report after reviewing and redacting personal paths or other sensitive information. The plugin logs connection stages and error codes, not transcripts, credentials, note contents, tool arguments or raw CLI output.
4. Set the log level back to **Info** or **Off** when finished. The plugin keeps at most two log files of up to 1 MiB each.

## Releases

Maintainers can run **Actions → Release → Run workflow** on `main` and select
**patch**, **minor**, or **major**. The workflow runs checks, bumps the manifest and
package versions together, pushes the version commit and tag, and publishes the
three plugin files. It uses GitHub's automatic `GITHUB_TOKEN`; no personal
access token or repository secret is needed. If branch or tag protection blocks
the release, use the repository's approved release process rather than weakening protection.

## Privacy

The plugin sends requests through your local Copilot CLI. Prompts, selected text and information the agent reads may be sent to the Copilot service. The current-note toggle includes the note path, not its contents, in new messages. User-configured MCP servers can exchange data with their own services if you enable configuration discovery and approve their use.
