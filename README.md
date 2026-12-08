# GitHub Copilot Vault

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Obsidian Desktop: 1.15.1+](https://img.shields.io/badge/Obsidian%20Desktop-1.15.1%2B-purple)](#requirements)

A GitHub Copilot chat sidebar for [Obsidian](https://obsidian.md), built on the official
[`@microsoft/copilot-sdk`](https://www.npmjs.com/package/@microsoft/copilot-sdk) and your local Copilot CLI.

## Features

- **Copilot Fusion** — pick Fusion Standard, High or Max (plus Auto and every model your plan allows) from the model picker.
- **Agent chat** — Copilot can read, search, create and edit notes, and asks before every change.
- **Vault-native tools** — search (titles, headings, tags, aliases, then content), read, list, create, find/replace edit and append, all through Obsidian's vault API. `.obsidian/` and paths outside the vault are blocked.
- **Inline approvals** — permission requests appear in the chat thread: Allow, Allow for this chat, or Deny.
- **Streaming** markdown with wikilinks, collapsible reasoning and tool calls, copy and insert-into-note.
- **Your Copilot setup** — optionally loads your `~/.copilot` MCP servers, skills and agents.
- **Never hangs** — connection and session start are time-limited with clear errors and Retry.

## Requirements

- Obsidian 1.15.1 or later on desktop. Obsidian Mobile is not supported.
- [GitHub Copilot CLI](https://github.com/github/copilot-cli) installed and signed in (`copilot` then `/login`)
- On Windows, use the native `copilot.exe` (for example, from WinGet), not an npm `copilot.cmd` shim. If auto-detection fails, set the full executable path under **Settings → GitHub Copilot Vault → Copilot CLI path**. Windows has not been verified end-to-end.

## Install

Copy `main.js`, `manifest.json` and `styles.css` from a release (or `npm run build`) into
`<vault>/.obsidian/plugins/github-copilot-vault/`, then enable **GitHub Copilot Vault** in Community plugins.

## Development

```bash
npm install
npm test          # unit tests
npm run build     # typecheck + bundle main.js
npm run test:sdk  # live check against your CLI (connects, lists models, no prompt)
node scripts/smoke-sdk.mjs --send   # also sends one short prompt
```

## Privacy

The plugin talks only to the local Copilot CLI process. Note content is sent to Copilot only when the
model reads it with a vault tool during your chat.
