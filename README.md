# GitHub Copilot Vault Agent

**This is an unofficial community plugin. It is not affiliated with or endorsed by GitHub or GitHub Copilot.**

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Obsidian Desktop: 1.14.4+](https://img.shields.io/badge/Obsidian%20Desktop-1.14.4%2B-purple)](#requirements)
[![CI](https://github.com/JeffSteinbok/obsidian-github-copilot/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/JeffSteinbok/obsidian-github-copilot/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/JeffSteinbok/obsidian-github-copilot)](https://github.com/JeffSteinbok/obsidian-github-copilot/releases/latest)

A GitHub Copilot chat sidebar for [Obsidian](https://obsidian.md), built on the official
[GitHub Copilot SDK](https://github.com/github/copilot-sdk) and your local Copilot CLI.

**Beta software.** You may encounter bugs even on the stable release channel.

![GitHub Copilot Vault Agent chat pane in Obsidian](docs/images/copilot-pane.png)

## Requirements

- Obsidian 1.14.4 or later on desktop. Obsidian Mobile is not supported.
- A current standalone [Node.js LTS](https://nodejs.org/) release. If auto-detection fails, set **Settings → GitHub Copilot Vault Agent → Node.js path**, then click **Reconnect**.
- A GitHub account with an active Copilot subscription and the [GitHub Copilot CLI](https://github.com/github/copilot-cli) installed separately and signed in (`copilot` then `/login`). Make sure `copilot` is available on your PATH before installing the plugin.
- On Windows, use the native `copilot.exe`, not a `copilot.cmd` shim.

## Install

### Community plugins (recommended for stable releases)

1. In Obsidian, open **Settings → Community plugins → Browse**.
2. Search for **GitHub Copilot Vault Agent** by Jeff Steinbok.
3. Select **Install**, then **Enable**.

### BRAT (for testing prereleases)

1. Install and enable [BRAT](https://github.com/TfTHacker/obsidian42-brat) from Community plugins.
2. In **Settings → BRAT**, select **Add beta plugin** and enter `JeffSteinbok/obsidian-github-copilot`.
3. Choose **Latest version** to follow the highest version, including prereleases. To pin a single build, select its version instead. Look for **(Prerelease)** to test a specific beta. If none are listed, only full releases are available.
4. Select **Add plugin**. Under **Community plugins**, enable **GitHub Copilot Vault Agent** if needed.

### Manual installation

Download `main.js`, `manifest.json` and `styles.css` from the [latest stable release](https://github.com/JeffSteinbok/obsidian-github-copilot/releases/latest). Copy all three into `<vault>/.obsidian/plugins/github-copilot-vault/`, reload Obsidian and enable **GitHub Copilot Vault Agent** under **Community plugins**.

For upgrades, replace the three release files and leave `data.json` in place.

If you installed 0.1.1, rename `.obsidian/plugins/github-copilot-vault-agent/`
to `.obsidian/plugins/github-copilot-vault/` before replacing the release files.
If the restored folder already exists, copy `data.json` from the 0.1.1 folder
into it to carry over your settings. After copying, disable the 0.1.1 plugin or
delete its `github-copilot-vault-agent` folder before reloading Obsidian.
Then reload Obsidian and enable the restored plugin.

## Start a chat

Click the Copilot ribbon icon or run **GitHub Copilot Vault Agent: Open chat** from the command palette. In Vault mode, try “Find my notes tagged #project and summarize the next steps.” Review any proposed changes in the chat before approving them.

- **Choose a model.** Use Auto or choose an available model, including Fusion Standard, High or Max if your plan allows.
- **Work with notes.** Search by title, heading, tag, alias or content. Ask Copilot to create, edit or append to Markdown notes, or count characters without shell access. Counts distinguish Unicode code points from UTF-16 code units.
- **Follow a reply.** Expand the step count to inspect reasoning and tool calls. The list collapses when the reply finishes. Send a follow-up while Copilot works to steer it in Vault mode. Copy a reply, follow wikilinks or insert the response into a note.

### Optional connections and modes

- **MCP servers.** In plugin settings, turn on **Use my Copilot configuration** to discover servers from `~/.copilot`. The plugin reads Copilot CLI configuration, not VS Code’s MCP configuration.
- **GitHub cloud connectors (preview).** In Vault mode, also enable **GitHub cloud connectors** and start a new chat. Services already connected through GitHub use the usual approval prompts. Availability depends on your account, runtime and organization policy.
- **Agent mode (preview).** Enable this in settings to use the CLI’s ACP interface. [Review its broader access](#privacy) first. The agent manages authentication separately and supplies the model list after your first message. Fusion appears only if the agent offers it. Follow-ups queue until the current reply finishes. **Stop** cancels queued follow-ups.

### Sign in to an MCP server

These steps require a plugin build with **Sign in to MCP** and a Copilot CLI that supports MCP OAuth.

1. In Vault mode enable **Use my Copilot configuration**. Send a message and wait for the response to finish.
2. Select **Check MCP and connectors** in Settings. If a server reports `needs-auth`, choose **Sign in to MCP** to list eligible servers. Only enabled, user-configured servers reported by the active chat are eligible. The CLI must confirm that policy allows third-party MCP.
3. Choose a server you trust. This starts OAuth discovery and may register a client with the provider. Verify the displayed HTTPS origin before choosing **Open in browser**. Complete sign-in, then check MCP and connectors again to verify the server is connected.
4. To stop an attempt, select **Cancel sign-in and reconnect** or reconnect Copilot from Settings. This stops the CLI, including any active turn and pending sign-ins. Closing the browser alone may leave the CLI waiting until its timeout.

The Copilot CLI handles PKCE, the local loopback callback and token exchange. Vault mode requests in-memory token storage for the session. Reconnecting may require signing in again. The plugin does not save credentials or include the authorization URL in diagnostics. This flow requires an HTTPS authorization endpoint. It excludes workspace, plugin and managed servers.

## Troubleshooting

### MCP and cloud connector status

For MCP or cloud connector problems, open **Settings → GitHub Copilot Vault Agent** and select **Check MCP and connectors**. The snapshot reports authentication type, account-match and connected-connector counts, and the active chat's connector availability, MCP server states, and tool allowlist. Send a message first to check an active chat. This read-only check does not start servers or expose account IDs, credentials, or server names. A server without a live observation may show `unobserved`. Pending and unobserved servers may still connect. If the CLI reports an organization policy block, contact your administrator. Copy connection status omits the displayed sign-in name.

### Diagnostic logs

1. By default, **Info** diagnostics are kept in memory and only errors are sent to Obsidian's developer console. To include detailed lifecycle events and show all enabled events in the console, set **Diagnostic log level** to **Debug** in **Settings → GitHub Copilot Vault Agent**, then reproduce the problem.
2. Run **GitHub Copilot Vault Agent: Copy recent diagnostics** from the command palette to copy the bounded in-memory history. Alternatively, inspect Obsidian's developer console. Console output is rate-limited.
3. Review entries before including them in a bug report. Diagnostics contain operational metadata, not prompts, chat, notes, paths, credentials, tool payloads or raw SDK/CLI output.
4. Set the log level back to **Info** or **Off** when finished. **Off** stops collection and output and clears the recent history. History is lost when the plugin is reloaded; this version does not write diagnostic log files or delete files left by older versions.

### Copilot CLI not found

If you haven’t installed the CLI, follow [Requirements](#requirements) to install it and sign in.

The plugin checks PATH and common installation folders. If `copilot` works in your terminal but Obsidian can’t find it, the two apps may have different PATH settings. Set the full executable path under **Settings → GitHub Copilot Vault Agent → Copilot CLI path** and click **Reconnect**. On Windows, choose `copilot.exe` or the CLI’s `.js` entry. The `.cmd` and `.ps1` shims cannot be started directly.

CLI and Node.js path overrides apply only to the current device. After an upgrade, other devices use auto-detection until you set an override on each one.

### CLI version not supported

The message shows the CLI protocol and the protocol the plugin requires. Run `copilot update` if your CLI is too old. Update the plugin if the CLI uses a newer protocol.

### Node.js not found or too old

Install a standalone Node.js release as described in [Requirements](#requirements). The plugin supports Node.js 20.19+ on the 20.x line and Node.js 22.12 or newer. Set the full path to the Node.js executable if auto-detection picks the wrong version.

### Not signed in

Run `copilot` in a terminal and use `/login`. Then click **Reconnect** in the plugin.

### No Copilot access

Check your [Copilot settings](https://github.com/settings/copilot) for plan access or sign in with a different account. If an organization policy blocks the request, ask your administrator about the affected model or feature.

### Rate limit or quota

For rate limits, wait and retry or choose another model. If you've used your request or credit allowance, switch to an included model or check billing.

### Model not available

If your saved model becomes unavailable, the plugin switches to the default model. Use **Retry** to send the prompt again, or pick a different model.

### Network or proxy errors

Check that your network or proxy can reach GitHub Copilot. After restoring access, retry the failed request or reconnect if the failure occurred during setup.

### Copilot stopped responding

Use **Stop** if a response stalls, or **Reconnect** if the CLI or its Node.js host exits. Partial responses from a failed turn are marked **Incomplete**. If the CLI starts slowly, raise **Connection timeout** in settings.

### Reporting a bug

**Report a bug** opens the GitHub issue form and pre-fills known versions and the error kind. **Copy diagnostics** copies the same fields. Both omit note content, prompts, credentials, and local paths.

## Privacy

- The plugin requires a GitHub account with an active Copilot subscription. It sends requests through your local Copilot CLI. Prompts, selected text and information the agent reads may be sent to the Copilot service. When enabled, the current-note toggle attaches the note path to new messages.
- The plugin retains a bounded recent history of sanitized diagnostic events in memory and writes errors to Obsidian's developer console by default. Debug enables additional console output; Off disables both. It writes no diagnostic log files. It also writes a temporary SDK host script to the operating system's temporary directory when connecting to the CLI.
- The CLI runs with your vault as its working directory. Vault mode exposes the plugin's vault tools and, if you enable configuration discovery, your configured MCP tools. Opting into cloud connectors also makes already-connected GitHub connector tools available when supported. Vault tools read notes without prompting and exclude hidden, linked, and configuration files. CLI built-in tools are unavailable in Vault mode.
- Agent mode uses the CLI's broader built-in capabilities and configuration, including possible file and shell access outside the vault-tool restrictions. ACP permission requests are presented for approval when supported by the agent. The Vault mode configuration-discovery toggle, custom instructions, and vault-tool path protections do not constrain the CLI's own tools. Use Agent mode only if you trust the CLI and its configuration.
- In Vault mode, note changes prompt in chat by default. **Allow note changes without approval** skips prompts for creating notes, appending text, and replacing one exact passage; it does not relax the vault-tool path protections above. To replace all or nearly all of a note, use full content replacement, which always prompts. The edit tool treats a passage covering at least 90% of the normalized note length as a full replacement. For this check it removes a leading byte order mark (BOM), converts line endings to LF, applies Unicode NFC, and trims surrounding whitespace on both strings. Passage edits still require an exact match in the original note. If you approve an eligible tool for the session, later eligible uses of that tool in the same session skip the prompt. Passage edits return up to 60,000 characters of the previous note and indicate truncation. Appends return only the updated path.
- User-configured MCP servers can exchange data with their own services if you enable configuration discovery and approve their use.
- Assistant Markdown is sanitized and rendered independently of Obsidian's Markdown processors. Remote Markdown images appear as links and only open when clicked.

### Desktop APIs

#### Process launch

- The plugin uses `child_process` to start a separate Node.js host, which starts the Copilot CLI. In Agent mode the host also starts an ACP CLI process and a local vault-tool gateway. Processes launch without a shell.

#### Filesystem access

- The plugin uses `fs` to locate the Node.js and Copilot CLI executables, create and clean up the temporary host script, and check for linked or special files before vault tools access them. Vault note content goes through Obsidian's vault API.

#### Vault enumeration

- The search and list tools enumerate Markdown notes and folder entries through Obsidian's vault API. The configured settings folder is excluded.

#### Clipboard access

- The Copy button writes an assistant response to the clipboard. Copy diagnostics on an error writes the version and error fields listed above. The sidebar menu's Copy diagnostics writes only the plugin version, the build commit when the build includes one, and the Obsidian version. The separate Copy recent diagnostics command copies the sanitized in-memory event history described above. Copy connection status writes connection versions and the MCP snapshot without the sign-in name, server names or sign-in links. The plugin does not read the clipboard.

#### Electron access

The plugin uses the browser clipboard API for its copy buttons. It does not load Electron's clipboard, shell, or remote APIs.

## Contributing

See the [development guide](CONTRIBUTING.md) for building, testing, contributing and releasing.
