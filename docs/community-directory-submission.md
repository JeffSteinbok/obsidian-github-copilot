# Community directory submission description

GitHub Copilot Vault Agent adds a chat sidebar to Obsidian. It connects to a locally installed and signed-in Copilot CLI and provides tools for finding, reading and updating Markdown notes through Obsidian.

- Vault mode's note tools reject hidden, configuration, linked and special paths. Note changes require approval by default; optional settings can relax approval for eligible edits but do not change path protections. Full replacements always require approval.
- Optional Agent mode uses the CLI's broader capabilities, including possible file and shell access outside the vault-tool restrictions. ACP permission requests are presented when supported by the agent.
- The plugin uses `child_process` to launch a separate Node.js host, which starts the Copilot CLI. Both launch without a shell.
- It uses `fs` to find the CLI and Node.js, create and clean up the temporary host script and check for linked or special files before accessing them through vault tools.
- Search and list enumerate notes and folders through Obsidian's vault API and exclude the configured settings folder.
- Copy actions write a response, support details, or the user-requested sanitized recent diagnostic history to the clipboard. The plugin does not read the clipboard.
