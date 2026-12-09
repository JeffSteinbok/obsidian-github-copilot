const README_URL = "https://github.com/JeffSteinbok/obsidian-github-copilot/blob/main/README.md";

export const DOCS = {
  requirements: "requirements",
  install: "install",
  troubleshooting: "troubleshooting",
  cliPath: "copilot-cli-not-found",
  protocol: "cli-version-not-supported",
  node: "nodejs-not-found-or-too-old",
  login: "not-signed-in",
  access: "no-copilot-access",
  quota: "rate-limit-or-quota",
  model: "model-not-available",
  network: "network-or-proxy-errors",
  stopped: "copilot-stopped-responding",
  report: "reporting-a-bug",
} as const;

export function docsUrl(anchor: keyof typeof DOCS): string {
  return `${README_URL}#${DOCS[anchor]}`;
}
