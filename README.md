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
- [GitHub Copilot CLI](https://github.com/github/copilot-cli) installed and signed in (`copilot` then `/login`)
- On Windows, use the native `copilot.exe`, not a `copilot.cmd` shim.

## Install

Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/JeffSteinbok/obsidian-github-copilot/releases/latest).
Copy them into `<vault>/.obsidian/plugins/github-copilot-vault/`, then enable **GitHub Copilot** in Community plugins.
When upgrading, back up the plugin folder first and replace only those three files. Leave `data.json` in place to keep your settings.

## Development

```bash
git clone https://github.com/JeffSteinbok/obsidian-github-copilot.git
cd obsidian-github-copilot
npm ci
npm run lint
npm test
npm run build
npm run test:sdk          # optional: real signed-in CLI, connects and lists models
npm run test:sdk -- --send # also sends one synthetic prompt; may use Copilot credits
```

## Troubleshooting

Set **Diagnostic log level** in **Settings → GitHub Copilot** to Off, Error, Warn, Info (default) or Debug. Logs appear in Obsidian's developer console and in the local folder shown next to the setting. On macOS this is `~/Library/Logs/GitHub Copilot for Obsidian/`, outside a typical vault. The plugin keeps two log files of up to 1 MiB each. It logs connection stages and error codes, not transcripts, credentials, note contents, tool arguments or raw CLI output.

## Releases

Maintainers can run **Actions → Release → Run workflow** on `main` and select
**patch**, **minor**, or **major**. The workflow runs checks, bumps the manifest and
package versions together, pushes the version commit and tag, and publishes the
three plugin files. It uses GitHub's automatic `GITHUB_TOKEN`; no personal
access token or repository secret is needed. If branch or tag protection blocks
the release, use the repository's approved release process rather than weakening protection.

## Privacy

The plugin sends requests through your local Copilot CLI. Prompts, selected text and information the agent reads may be sent to the Copilot service. The current-note toggle includes the note path, not its contents, in new messages. User-configured MCP servers can exchange data with their own services if you enable configuration discovery and approve their use.
