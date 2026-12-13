// @vitest-environment node
import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { bugReportUrl, diagnosticText, supportDiagnosticText } from "./bugReport";

interface IssueTemplate {
  body: Array<{ id?: string; attributes: { options?: string[] } }>;
}

const versions = { pluginVersion: "0.1.1", obsidianVersion: "1.14.4", cliVersion: "1.0.123", nodeVersion: "24.1.0", osVersion: "25.0.0" };

it.each([["darwin", "macOS"], ["win32", "Windows"], ["linux", "Linux"], ["aix", "Other"]] as const)(
  "uses template field IDs and prefills the %s dropdown option", (platform, option) => {
    const template = parse(readFileSync(".github/ISSUE_TEMPLATE/bug_report.yml", "utf8")) as IssueTemplate;
    const url = new URL(bugReportUrl({ ...versions, platform, kind: "cli-exited" }));
    expect(url.searchParams.get("template")).toBe("bug_report.yml");
    expect(url.searchParams.get("title")).toBe("[cli-exited] ");
    expect(url.searchParams.get("platform")).toBe(option);
    expect(url.searchParams.get("error-kind")).toBe("cli-exited");
    expect(url.searchParams.get("runtime-versions")).toBe("Copilot CLI 1.0.123, Node.js 24.1.0, OS release 25.0.0");
    expect(template.body.find(({ id }) => id === "platform")?.attributes.options).toContain(option);
    for (const [key] of url.searchParams) {
      if (key === "template" || key === "title") continue;
      expect(template.body.some(({ id }) => id === key)).toBe(true);
    }
    expect(url.href.length).toBeLessThan(2000);
  },
);

it("allows only versions, platform and error kind in the link or copied diagnostics", () => {
  const details = {
    ...versions, platform: "linux" as const, pluginVersion: "../private/1.0.0", obsidianVersion: "user@example.com",
    cliVersion: "C:\\private\\v1.0.0", nodeVersion: "some private prompt", osVersion: "x".repeat(2100),
    login: "secret", prompt: "private prompt", path: "/private/path", token: "secret",
  };
  const params = new URL(bugReportUrl(details)).searchParams;
  expect(Object.fromEntries(params)).toEqual({
    template: "bug_report.yml", platform: "Linux", "runtime-versions": "unknown", "obsidian-version": "unknown", "plugin-version": "unknown",
  });
  expect(diagnosticText(details)).toBe("plugin-version: unknown\nobsidian-version: unknown\nplatform: Linux\nruntime-versions: unknown");
});

it("limits support diagnostics to version and valid build commit", () => {
  const base = { pluginVersion: "0.1.7", obsidianVersion: "1.14.4" };
  expect(supportDiagnosticText({ ...base, buildCommit: "abc1234def56" })).toBe("plugin-version: 0.1.7\nbuild-commit: abc1234def56\nobsidian-version: 1.14.4");
  expect(supportDiagnosticText({ ...base, buildCommit: "/Users/me/vault" })).toBe("plugin-version: 0.1.7\nobsidian-version: 1.14.4");
});
