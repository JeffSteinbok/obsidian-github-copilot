# Community directory submission description

GitHub Copilot Vault Agent adds a chat sidebar to Obsidian. It connects to a locally installed and signed-in Copilot CLI and provides tools for finding, reading and updating Markdown notes through Obsidian.

- The plugin uses `child_process` to launch a separate Node.js host, which starts the Copilot CLI. Both launch without a shell.
- It uses `fs` to find the CLI and Node.js, create and clean up the temporary host script, write local diagnostic logs and check for linked or special files before accessing them through vault tools.
- Search and list enumerate notes and folders through Obsidian's vault API and exclude the configured settings folder.
- The Copy button writes an assistant response to the clipboard.
