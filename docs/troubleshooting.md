# Troubleshooting

## MCP and cloud connector status

For MCP or cloud connector problems, open **Settings → GitHub Copilot Vault Agent** and select **Check MCP and connectors** under **Connection status**. Without an active chat, expand **User-configured MCP servers** to see what the CLI reports from your user configuration. These servers are marked `unobserved`: the check hasn't verified if they are enabled or loaded in a chat.

Send a message in Vault mode and run the check again to see the chat's effective **Configured MCP servers** and **Cloud runtime servers**, including their states and the configured source when available. A service can be connected to your account without being loaded in the chat.

The check is read-only and does not start servers. A server without a live observation may show `unobserved`; pending and unobserved servers may still connect. If the CLI reports an organization policy block, contact your administrator. Names are shown only in Settings; **Copy connection status**, copied diagnostics, and bug reports do not include them or any connection configuration. **Copy connection status** also omits the displayed sign-in name.

## Sign in to an MCP server

These steps require a plugin build with **Sign in to MCP** and a Copilot CLI that supports MCP OAuth. Release 0.2.1 does not support signing in to MCP through the plugin.

1. In Vault mode enable **Use my Copilot configuration**. Send a message and wait for the response to finish.
2. Select **Check MCP and connectors** in Settings. If a server reports `needs-auth`, choose **Sign in to MCP** to list eligible servers. Only enabled, user-configured servers reported by the active chat are eligible. The CLI must confirm that policy allows third-party MCP.
3. Choose a server you trust. This starts OAuth discovery and may register a client with the provider. Verify the displayed HTTPS origin before choosing **Open in browser**. Complete sign-in, then check MCP and connectors again to verify the server is connected.
4. To stop an attempt, select **Cancel sign-in and reconnect** or reconnect Copilot from Settings. This stops the CLI, including any active turn and pending sign-ins. Closing the browser alone may leave the CLI waiting until its timeout.

The Copilot CLI handles PKCE, the local loopback callback and token exchange. Vault mode requests in-memory token storage for the session. Reconnecting may require signing in again. The plugin does not save credentials or include the authorization URL in diagnostics. This flow requires an HTTPS authorization endpoint. It excludes workspace, plugin and managed servers.

## Diagnostic logs

**Current main:** By default, **Info** diagnostics are kept in memory and only errors are sent to Obsidian's developer console. To include detailed lifecycle events and show all enabled events in the console, set **Diagnostic log level** to **Debug** in **Settings → GitHub Copilot Vault Agent**, then reproduce the problem.

Run **GitHub Copilot Vault Agent: Copy recent diagnostics** from the command palette to copy the bounded in-memory history, or inspect Obsidian's developer console (output is rate-limited). Review entries before sharing them. Diagnostics contain operational metadata, not prompts, chat, notes, paths, credentials, tool payloads or raw SDK/CLI output.

Set the log level back to **Info** or **Off** when finished. **Off** stops collection and output and clears recent history. History is lost when the plugin is reloaded; current main does not write diagnostic log files or delete files left by older versions.

**Release 0.2.1:** Diagnostics are written outside the vault to the local log folder shown beside the log-level setting, as `copilot.log` and `copilot.previous.log`, at most two files of up to 1 MiB each. On macOS the folder is `~/Library/Logs/GitHub Copilot Vault Agent/`. Set the level to **Debug** to reproduce, review and redact entries before sharing, and return it to **Info** or **Off** afterward. The release does not provide the in-memory copy command described above. Its connection-status copy includes the displayed sign-in name; review it before sharing.

## Copilot CLI not found

If you haven't installed the CLI, follow [Requirements](../README.md#requirements) to install it and sign in.

The plugin checks PATH and common installation folders. If `copilot` works in your terminal but Obsidian can't find it, the two apps may have different PATH settings. Set the full executable path under **Settings → GitHub Copilot Vault Agent → Copilot CLI path** and click **Reconnect**. On Windows, choose `copilot.exe` or the CLI's `.js` entry. The `.cmd` and `.ps1` shims cannot be started directly.

CLI and Node.js path overrides apply only to the current device. After an upgrade, other devices use auto-detection until you set an override on each one.

## CLI version not supported

The message shows the CLI protocol and the protocol the plugin requires. Run `copilot update` if your CLI is too old. Update the plugin if the CLI uses a newer protocol.

## Node.js not found or too old

Install a standalone Node.js release as described in [Requirements](../README.md#requirements). The plugin supports Node.js 20.19+ on the 20.x line and Node.js 22.12 or newer. Set the full path to the Node.js executable if auto-detection picks the wrong version.

## Not signed in

Run `copilot` in a terminal and use `/login`. Then click **Reconnect** in the plugin.

## No Copilot access

Check your [Copilot settings](https://github.com/settings/copilot) for plan access or sign in with a different account. If an organization policy blocks the request, ask your administrator about the affected model or feature.

## Rate limit or quota

For rate limits, wait and retry or choose another model. If you've used your request or credit allowance, switch to an included model or check billing.

## Model not available

If your saved model becomes unavailable, the plugin switches to the default model. Use **Retry** to send the prompt again, or pick a different model.

## Network or proxy errors

Check that your network or proxy can reach GitHub Copilot. After restoring access, retry the failed request or reconnect if the failure occurred during setup.

## Copilot stopped responding

Use **Stop** if a response stalls, or **Reconnect** if the CLI or its Node.js host exits. Partial responses from a failed turn are marked **Incomplete**. If the CLI starts slowly, raise **Connection timeout** in settings.

## Reporting a bug

**Report a bug** opens the GitHub issue form and pre-fills known versions and the error kind. **Copy diagnostics** copies the same fields. Both omit note content, prompts, credentials, and local paths.

## Upgrading from 0.1.1

Rename `.obsidian/plugins/github-copilot-vault-agent/` to `.obsidian/plugins/github-copilot-vault/` before replacing the release files. If the restored folder already exists, copy `data.json` from the 0.1.1 folder into it to carry over your settings. After copying, disable the 0.1.1 plugin or delete its `github-copilot-vault-agent` folder before reloading Obsidian. Then reload Obsidian and enable the restored plugin.

## Vault edit details

The edit tool treats a passage covering at least 90% of the normalized note length as a full replacement. For this check it removes a leading byte order mark (BOM), converts line endings to LF, applies Unicode NFC, and trims surrounding whitespace on both strings. Passage edits still require an exact match in the original note. Passage edits return up to 60,000 characters of the previous note and indicate truncation. Appends return only the updated path.

## Clipboard details

The Copy button writes an assistant response to the clipboard. Copy diagnostics on an error writes the version and error fields described above. The sidebar menu's Copy diagnostics writes only the plugin version, the build commit when the build includes one, and the Obsidian version. The separate Copy recent diagnostics command copies the sanitized in-memory event history described above. Copy connection status writes connection versions and the MCP snapshot without the sign-in name, server names or sign-in links. The plugin does not read the clipboard.
