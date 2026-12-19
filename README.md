# GitHub Copilot Vault Agent

**Unofficial community plugin; not affiliated with or endorsed by GitHub.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Obsidian release](https://img.shields.io/github/v/release/JeffSteinbok/obsidian-github-copilot?style=flat&logo=obsidian&label=Release&color=purple)](https://community.obsidian.md/plugins/github-copilot-vault)
[![CI](https://github.com/JeffSteinbok/obsidian-github-copilot/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JeffSteinbok/obsidian-github-copilot/actions/workflows/ci.yml)

Chat with GitHub Copilot in [Obsidian](https://obsidian.md) using the [Copilot SDK](https://github.com/github/copilot-sdk) and your local Copilot CLI. **Beta software:** even stable releases may contain bugs.

📖 [Getting started](https://github.com/JeffSteinbok/obsidian-github-copilot#start-a-chat) · [Troubleshooting](https://github.com/JeffSteinbok/obsidian-github-copilot/blob/main/docs/troubleshooting.md) · [Privacy](https://github.com/JeffSteinbok/obsidian-github-copilot#privacy) · [Development](https://github.com/JeffSteinbok/obsidian-github-copilot/blob/main/CONTRIBUTING.md)

<img src="docs/images/copilot-pane.png" alt="GitHub Copilot Vault Agent chat pane in Obsidian" width="50%">

## Requirements

- Obsidian 1.14.4 or later on desktop; Obsidian Mobile is not supported.
- A standalone [Node.js LTS](https://nodejs.org/) release.
- A GitHub account with an active Copilot subscription and the separately installed [GitHub Copilot CLI](https://github.com/github/copilot-cli). Run `copilot` and `/login` to sign in, and make sure `copilot` is on your PATH. On Windows, use `copilot.exe`, not the `.cmd` shim.

## Install

### Community plugins (recommended for stable releases)

In Obsidian, open **Settings → Community plugins → Browse**, search for **GitHub Copilot Vault Agent** by Jeff Steinbok, then install and enable it.

### BRAT (for testing prereleases)

Install [BRAT](https://github.com/TfTHacker/obsidian42-brat), then choose **Add beta plugin** in its settings and enter `JeffSteinbok/obsidian-github-copilot`. Choose **Latest version** to follow prereleases or select a specific version, add the plugin, and enable it under **Community plugins**.

### Manual installation

Download `main.js`, `manifest.json` and `styles.css` from the [latest stable release](https://github.com/JeffSteinbok/obsidian-github-copilot/releases/latest) into `<vault>/.obsidian/plugins/github-copilot-vault/`. Reload Obsidian and enable the plugin. For upgrades, replace those files but keep `data.json`. For 0.1.1 migration, see the [installation notes](docs/troubleshooting.md#upgrading-from-011).

## Start a chat

1. Click the Copilot ribbon icon or run **GitHub Copilot Vault Agent: Open chat**.
2. Choose Auto or an available model, then ask a question such as “Find my notes tagged #project and summarize the next steps.”
3. Review proposed note changes in chat before approving them. Expand the step count to inspect reasoning and tool calls; copy replies, follow wikilinks or insert responses into notes.

### Optional connections and modes

- **Vault mode** searches and edits Markdown notes using the plugin's protected vault tools. Send a follow-up during a response to steer it.
- **MCP servers:** enable **Use my Copilot configuration** to discover servers in `~/.copilot` (not VS Code's MCP configuration). See [MCP sign-in](docs/troubleshooting.md#sign-in-to-an-mcp-server).
- **GitHub cloud connectors (preview):** in Vault mode, enable configuration discovery and **GitHub cloud connectors**, then start a new chat. Availability depends on your account, runtime and organization policy; connected services use the usual approval prompts.
- **Agent mode (preview):** enable it in settings for the CLI's ACP interface. It has [broader access](#privacy), manages authentication separately, and supplies models after the first message; Fusion appears only if offered. Follow-ups queue until the response ends; **Stop** cancels the queue.

## Privacy

- **Data sent:** A GitHub account and active Copilot subscription are required. Prompts, selected text and information read by the agent may flow through the local Copilot CLI to GitHub Copilot and, when enabled and used, to connector or MCP services. The current-note toggle attaches the note path to new messages.
- **Vault mode:** The CLI runs with the vault as its working directory. Vault tools read notes without prompting and exclude hidden, linked, configuration and special paths. CLI built-in tools are unavailable in this mode. Note changes require approval by default; **Allow note changes without approval** permits creating, appending and replacing one exact passage without a prompt, but does not relax path protections. Full or nearly full replacements always require approval; session approval can skip later prompts for eligible uses of the same tool. [Edit and approval details](docs/troubleshooting.md#vault-edit-details).
- **Agent mode:** The CLI's own configuration and broader built-in capabilities can access files and run shell commands outside Vault-mode restrictions. Vault-mode discovery settings, custom instructions and path protections do not constrain those tools. ACP permission requests are presented when supported by the agent; use this mode only if you trust the CLI and its configuration.
- **MCP sign-in:** User-configured servers can exchange data with their services if configuration discovery is enabled and their use approved. For supported OAuth sign-in, the CLI handles PKCE, the loopback callback and token exchange; Vault mode requests in-memory session token storage. Reconnecting may require sign-in again. The plugin does not save credentials or include authorization URLs in diagnostics. [Sign-in details](docs/troubleshooting.md#sign-in-to-an-mcp-server).
- **Diagnostics:** Current main retains a bounded, sanitized event history in memory, logs errors to Obsidian's developer console by default, and writes no diagnostic log files. Debug adds output; Off stops collection and output and clears history. Release **0.2.1**, however, writes local diagnostic files outside the vault; current main does not delete files left by older versions. [Diagnostic details](docs/troubleshooting.md#diagnostic-logs).
- Assistant Markdown is sanitized independently of Obsidian's Markdown processors. Remote Markdown images appear as links and open only when clicked.

### Desktop APIs

#### Process launch

The plugin uses `child_process` to launch a separate Node.js host and Copilot CLI. In Agent mode the host also starts an ACP CLI process and local vault-tool gateway. Processes launch without a shell.

#### Filesystem access

The plugin uses `fs` to find Node.js and the CLI, create and clean up a temporary host script, and check for linked or special files before vault tools access them. Vault note content uses Obsidian's vault API.

#### Vault enumeration

Search and list enumerate Markdown notes and folders through Obsidian's vault API, excluding the configured settings folder.

#### Clipboard access

Copy actions write responses, support information, connection status or user-requested sanitized recent diagnostics to the clipboard. The plugin does not read the clipboard. [What each action copies](docs/troubleshooting.md#clipboard-details).

#### Electron access

Copy buttons use the browser clipboard API; the plugin does not load Electron's clipboard, shell or remote APIs.

## Help

See the [troubleshooting guide](docs/troubleshooting.md) or [report a bug](https://github.com/JeffSteinbok/obsidian-github-copilot/issues/new/choose).

<!-- Keep existing in-app and external README anchors linked to their topics. -->
<a id="troubleshooting"></a>[Full guide](docs/troubleshooting.md#troubleshooting) ·
<a id="mcp-and-cloud-connector-status"></a>[Connection status](docs/troubleshooting.md#mcp-and-cloud-connector-status) ·
<a id="sign-in-to-an-mcp-server"></a>[MCP sign-in](docs/troubleshooting.md#sign-in-to-an-mcp-server) ·
<a id="diagnostic-logs"></a>[Diagnostics](docs/troubleshooting.md#diagnostic-logs) ·
<a id="copilot-cli-not-found"></a>[CLI not found](docs/troubleshooting.md#copilot-cli-not-found) ·
<a id="cli-version-not-supported"></a>[CLI version](docs/troubleshooting.md#cli-version-not-supported) ·
<a id="nodejs-not-found-or-too-old"></a>[Node.js](docs/troubleshooting.md#nodejs-not-found-or-too-old) ·
<a id="not-signed-in"></a>[Sign-in](docs/troubleshooting.md#not-signed-in) ·
<a id="no-copilot-access"></a>[Access](docs/troubleshooting.md#no-copilot-access) ·
<a id="rate-limit-or-quota"></a>[Quota](docs/troubleshooting.md#rate-limit-or-quota) ·
<a id="model-not-available"></a>[Model](docs/troubleshooting.md#model-not-available) ·
<a id="network-or-proxy-errors"></a>[Network](docs/troubleshooting.md#network-or-proxy-errors) ·
<a id="copilot-stopped-responding"></a>[Stopped responding](docs/troubleshooting.md#copilot-stopped-responding) ·
<a id="reporting-a-bug"></a>[Bug reports](docs/troubleshooting.md#reporting-a-bug)

## Contributing

See the [development guide](CONTRIBUTING.md) for building, testing, contributing and releasing.
