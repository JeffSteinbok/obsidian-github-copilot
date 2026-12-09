import { isCopilotErrorKind, safeVersion, type CopilotErrorKind } from "./errors";

interface ReportDetails {
  pluginVersion: string;
  obsidianVersion: string;
  platform: NodeJS.Platform;
  osVersion?: string;
  cliVersion?: string;
  nodeVersion?: string;
  kind?: CopilotErrorKind;
}

function reportFields(details: ReportDetails): Record<string, string> {
  const platform = { darwin: "macOS", win32: "Windows", linux: "Linux" }[details.platform as "darwin" | "win32" | "linux"] ?? "Other";
  const runtimes = [
    ["Copilot CLI", safeVersion(details.cliVersion)],
    ["Node.js", safeVersion(details.nodeVersion)],
    ["OS release", safeVersion(details.osVersion)],
  ].flatMap(([label, version]) => version ? [`${label} ${version}`] : []);
  const fields: Record<string, string> = {
    "plugin-version": safeVersion(details.pluginVersion) ?? "unknown",
    "obsidian-version": safeVersion(details.obsidianVersion) ?? "unknown",
    platform,
    "runtime-versions": runtimes.join(", ") || "unknown",
  };
  if (isCopilotErrorKind(details.kind)) fields["error-kind"] = details.kind;
  return fields;
}

export function bugReportUrl(details: ReportDetails): string {
  const url = new URL("https://github.com/JeffSteinbok/obsidian-github-copilot/issues/new");
  url.search = new URLSearchParams({
    template: "bug_report.yml",
    ...(isCopilotErrorKind(details.kind) ? { title: `[${details.kind}] ` } : {}),
    ...reportFields(details),
  }).toString();
  return url.href;
}

export function diagnosticText(details: ReportDetails): string {
  return Object.entries(reportFields(details)).map(([key, value]) => `${key}: ${value}`).join("\n");
}
