import type { CopilotService } from "../services/CopilotService";

// Keep the interactive controls separate from the copyable diagnostic text.
export function renderMcpSignIn(container: HTMLElement, service: CopilotService, current: () => boolean): void {
  const status = container.createDiv();
  const actions = container.createDiv();
  const button = (text: string, run: () => Promise<void>) => {
    actions.createEl("button", { text, type: "button" }).onclick = () => {
      if (!current()) return;
      actions.empty();
      void run().catch(() => {
        status.textContent = "Could not start MCP sign-in. Check the active chat and CLI version, then try again.";
      });
    };
  };
  button("Sign in to MCP", async () => {
    status.textContent = "Checking eligible servers…";
    const servers = await service.mcpSignInServers();
    if (!current()) return;
    status.textContent = servers.length
      ? "Choose a server you trust. The CLI keeps tokens in memory for this session."
      : "No eligible user server needs sign-in, or the CLI cannot confirm MCP policy.";
    for (const server of servers) {
      button(`Sign in to ${server.name}`, async () => {
        status.textContent = "Starting sign-in…";
        // Manual servers have no per-login cancellation RPC. Stopping the
        // runtime also closes its loopback listener and clears session tokens.
        const cancel = container.createEl("button", { text: "Cancel sign-in and reconnect", type: "button" });
        cancel.onclick = () => {
          if (current()) void service.reconnect();
        };
        const login = await server.start();
        if (!current()) return;
        if (!login) {
          cancel.remove();
          status.textContent = "No browser needed. Check MCP and connectors again for current status.";
          return;
        }
        status.textContent = `Continue only if you trust ${login.origin} to authorize this server.`;
        button("Open in browser", async () => {
          const owner = container.ownerDocument.defaultView;
          if (!owner) throw new Error();
          login.open(owner);
          status.textContent = "Finish in your browser, then check MCP and connectors again to verify the connection.";
        });
      });
    }
  });
}
