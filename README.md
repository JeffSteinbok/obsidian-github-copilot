# GitHub Copilot Vault Agent

**This is an unofficial community plugin. It is not affiliated with or endorsed by GitHub or GitHub Copilot.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Obsidian Desktop: 1.14.4+](https://img.shields.io/badge/Obsidian%20Desktop-1.14.4%2B-purple)](#requirements)
[![CI](https://github.com/JeffSteinbok/obsidian-github-copilot/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JeffSteinbok/obsidian-github-copilot/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/JeffSteinbok/obsidian-github-copilot)](https://github.com/JeffSteinbok/obsidian-github-copilot/releases/latest)

A GitHub Copilot chat sidebar for [Obsidian](https://obsidian.md), built on the official
[GitHub Copilot SDK](https://github.com/github/copilot-sdk) and your local Copilot CLI.

**Tested on macOS only so far.**

![GitHub Copilot Vault Agent chat pane in Obsidian](docs/images/copilot-pane.png)

## Features

- **Copilot Fusion** — pick Fusion Standard, High or Max (plus Auto and every model your plan allows) from the model picker.
- **Agent chat** — Copilot can read, search, create and edit Markdown notes. Changes require approval by default.
- **Vault-native tools** — search by title, heading, tag, alias or content; read, list, create, edit and append through Obsidian's vault API. Vault tools don't access hidden, linked or configuration files.
- **Inline approvals** — permission requests appear in the chat thread. Enable **Allow note changes without approval** in plugin settings to skip prompts for creating notes, appending text, and replacing one exact passage. Full-note replacements always require approval. Passage edits and appends include a copy of the previous content in the tool result, which may be truncated for long notes.
- **Streaming** markdown with wikilinks, collapsible reasoning and tool calls, copy and insert-into-note.
- **Your Copilot setup** — optionally loads your `~/.copilot` MCP servers, skills and agents. Executable path overrides are stored on the current device.

## Requirements

- Obsidian 1.14.4 or later on desktop. Obsidian Mobile is not supported.
- A current standalone [Node.js LTS](https://nodejs.org/) release. If auto-detection fails, set **Settings → GitHub Copilot Vault Agent → Node.js path**, then click **Reconnect**.
- A GitHub account with an active Copilot subscription and the [GitHub Copilot CLI](https://github.com/github/copilot-cli) installed separately and signed in (`copilot` then `/login`). Make sure `copilot` is available on your PATH before installing the plugin.
- On Windows, use the native `copilot.exe`, not a `copilot.cmd` shim.

## Install

1. Install the [Copilot CLI](https://github.com/github/copilot-cli), make sure `copilot` runs from your PATH, and sign in with `/login`. Install standalone Node.js as described above.
2. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/JeffSteinbok/obsidian-github-copilot/releases/latest).
3. Copy them into `<vault>/.obsidian/plugins/github-copilot-vault-agent/`, then enable **GitHub Copilot Vault Agent** under Obsidian's Community plugins.
4. Open the chat sidebar. If the CLI is not detected, set its full executable path under **Settings → GitHub Copilot Vault Agent → Copilot CLI path** and click **Reconnect**. The plugin also checks common installation directories; desktop apps can inherit a different PATH from your terminal.

If you installed the old `github-copilot-vault` ID manually or via BRAT, disable it in Obsidian and back up its plugin folder. For a manual install, rename the folder to `github-copilot-vault-agent` and replace the three release files. For BRAT, reinstall from the same repository and copy `data.json` from the backup into the new plugin folder before enabling it. That file contains your vault settings, including any saved CLI and Node.js paths from older releases.

For later upgrades, replace the three release files and leave `data.json` in place.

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

1. Set **Diagnostic log level** to **Debug** in **Settings → GitHub Copilot Vault Agent**, then reproduce the problem.
2. Open the local log folder shown beside the setting and inspect `copilot.log` (or `copilot.previous.log` for rotated entries). On macOS the folder is `~/Library/Logs/GitHub Copilot Vault Agent/`. With **Debug** selected, all entries also appear in Obsidian's developer console. Other enabled levels show only errors in the console, and **Off** disables logging.
3. Include relevant entries with a bug report after reviewing and redacting personal paths or other sensitive information. The plugin logs connection stages and error codes, not transcripts, credentials, note contents, tool arguments or raw CLI output.
4. Set the log level back to **Info** or **Off** when finished. The plugin keeps at most two log files of up to 1 MiB each.

## Releases

Maintainers can run **Actions → Release → Run workflow** on `main` and select
**patch**, **minor**, or **major**. The workflow runs checks, bumps the manifest and
package versions together, pushes the version commit and tag, and publishes the
three plugin files.

Both **Release** and **Pre-release (BRAT beta)** use GitHub's automatic
`GITHUB_TOKEN` by default. If branch or tag rules require a different authorized
identity for the push, maintainers can set the optional `PAT_TOKEN` repository
secret to a personal access token with permission to push the version commit
and tag under those rules. Both workflows use that token for checkout and the
push when it is set to a non-placeholder value. Publishing the GitHub release
uses `GITHUB_TOKEN` in either case.

The pre-release workflow builds from `main` and ships the beta manifest as
`manifest.json` in the release assets for BRAT. `versions.json` tracks stable
releases, so the beta workflow leaves it unchanged.

## Privacy

- The plugin requires a GitHub account with an active Copilot subscription. It sends requests through your local Copilot CLI. Prompts, selected text and information the agent reads may be sent to the Copilot service. When enabled, the current-note toggle attaches the note path to new messages.
- The plugin writes diagnostic logs outside the vault to the local log folder shown in settings. It also writes a temporary SDK host script to the operating system's temporary directory when connecting to the CLI.
- The CLI runs with your vault as its working directory. Chat sessions expose the plugin's vault tools and, if you enable configuration discovery, your configured MCP tools. The vault tools read notes without prompting and exclude hidden, linked, and configuration files. CLI built-in tools are unavailable in chat sessions.
- Note changes prompt in chat by default. **Allow note changes without approval** skips prompts for creating notes, appending text, and replacing one exact passage. Full-note replacements always prompt. If you approve an eligible tool for the session, later eligible uses of that tool in the same session skip the prompt. User-configured MCP servers can exchange data with their own services if you enable configuration discovery and approve their use.
- Assistant Markdown is sanitized and rendered independently of Obsidian's Markdown processors. Remote Markdown images appear as links and only open when clicked.
