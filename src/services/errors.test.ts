// @vitest-environment node
import { readFileSync } from "node:fs";
import { DOCS, docsUrl } from "./docs";
import { classifyError, failure, serializeError, startupIssue, type CopilotErrorKind, type ErrorPhase } from "./errors";

const from = (message: string, data?: unknown) => Object.assign(new Error(message), { data });
const network = 'Request models.list failed with message: GenericFailure, {"kind":"network","message":"error sending request for url: Connection refused (os error 61) [ECONNREFUSED]"}';

it.each([
  [from("This session is not signed in.", { errorType: "authentication", errorCode: "no_account", remediation: "sign_in" }), "not-signed-in", "login", "reconnect"],
  [from("x", { errorCode: "no_account" }), "not-signed-in", "login", "reconnect"],
  [from("x", { remediation: "sign_in" }), "not-signed-in", "login", "reconnect"],
  [from("x", { statusCode: 401 }), "not-signed-in", "login", "reconnect"],
  [new Error("Authentication failed: Failed to validate SDK token (401): GitHub returned: Bad credentials"), "not-signed-in", "login", "reconnect"],
  [new Error("Not authenticated. Please authenticate first."), "not-signed-in", "login", "reconnect"],
  [from("x", { errorType: "authorization", remediation: "switch_account", statusCode: 403 }), "no-access", "access", "open-url"],
  [from("x", { statusCode: 403 }), "no-access", "access", "open-url"],
  [from("x", { remediation: "switch_account" }), "no-access", "access", "open-url"],
  [from("x", { errorType: "policy", statusCode: 403 }), "policy-blocked", "access", "open-docs"],
  [from("x", { dlpBlock: "prompt_dlp_blocked" }), "policy-blocked", "access", "open-docs"],
  [from("x", { errorCode: "cyber_policy" }), "policy-blocked", "access", "open-docs"],
  [from("x", { errorType: "rate_limit", errorCode: "unknown_code" }), "rate-limited", "quota", "switch-model"],
  [from("x", { statusCode: 429 }), "rate-limited", "quota", "switch-model"],
  [from("x", { errorCode: "user_model_rate_limited" }), "rate-limited", "quota", "switch-model"],
  [from("x", { statusCode: 402 }), "quota-exhausted", "quota", "open-url"],
  [from("x", { errorType: "quota" }), "quota-exhausted", "quota", "open-url"],
  [from("x", { errorType: "session_limits" }), "quota-exhausted", "quota", "open-url"],
  [from("x", { errorCode: "ai_credit_soft_cap_exhausted" }), "quota-exhausted", "quota", "open-url"],
  [new Error('Request session.create failed with message: session construction failed: Model "gpt-does-not-exist" is not available.'), "model-unavailable", "model", "retry"],
  [from('Execution failed: Model "gpt-does-not-exist" is not available.', { errorType: "query" }), "model-unavailable", "model", "retry"],
  [from("Model not supported.", { errorType: "query", providerErrorCode: "model_not_supported" }), "model-unavailable", "model", "retry"],
  [new Error(network), "network", "network", "retry"],
  [new Error("Execution failed: Failed to get response from the AI model; retried 5 times (total retry wait time: 23.00 seconds) Last error: connection refused [ECONNREFUSED]"), "network", "network", "retry"],
  [new Error("Connection is disposed."), "cli-exited", "stopped", "reconnect"],
  [new Error("Session disconnected while waiting for a response"), "cli-exited", "stopped", "reconnect"],
  [new Error("Timeout waiting for CLI server to start"), "timeout", "stopped", "reconnect"],
  [from("note path secret", { errorType: "not-yet-known", errorCode: "new-code" }), "unknown", "troubleshooting", "report-bug"],
  [from("successfully ignored", { errorType: "context_limit" }), "unknown", "troubleshooting", "new-chat"],
] as const)("classifies %o as %s", (input, kind, docs, action) => {
  expect(classifyError(input, "turn")).toMatchObject({ kind, docs, actions: expect.arrayContaining([action]) });
});

it.each([3, 5, undefined])("retains the negotiated protocol %s and advises the right upgrade", (found) => {
  const report = found === undefined ? "does not report a protocol version" : `reports version ${found}`;
  const error = serializeError(new Error(`SDK protocol version mismatch: SDK supports versions 4-4, but server ${report}.`), "handshake");
  expect(error.info.protocol).toEqual({ found, min: 4, max: 4 });
  const classified = classifyError(error, "connection");
  expect(classified.message).toContain(found ? `uses protocol ${found}` : "didn't report");
  expect(classified.message).toContain(found === 5 ? "Update the plugin" : "Run copilot update");
});

it("prioritizes structured error data and uses the latest transport event for untyped failures", () => {
  expect(classifyError(from("execution failed", { errorType: "query" }), "turn", true).kind).toBe("network");
  expect(classifyError(from("ECONNREFUSED", { errorType: "policy" }), "turn", true).kind).toBe("policy-blocked");
  expect(classifyError(serializeError(new Error(network), "catalog"), "connection"))
    .toMatchObject({ actions: expect.arrayContaining(["reconnect"]), facts: { phase: "catalog" } });
});

it("handles missing or malformed error fields without displaying or logging foreign data", () => {
  for (const input of [null, "some string", 1, { data: "" }, { data: { errorType: {}, errorCode: [], statusCode: "429", url: "invalid" } }]) {
    expect(classifyError(input, "connection").kind).toBe("unknown");
  }
  const input = from("Private note and prompt", { errorCode: "unknown_TOKEN", errorType: "unknown_type", message: "private", stack: "private" });
  const output = classifyError(input, "turn");
  expect(output.facts).toMatchObject({ errorCode: "unrecognized", errorType: "unrecognized" });
  expect(JSON.stringify(output)).not.toMatch(/Private|TOKEN|unknown_type/);
  expect(JSON.stringify(serializeError(input).info)).not.toMatch(/private|message|stack/);
});

it.each([
  ["https://github.com/settings/billing/plans", "https://github.com/settings/billing/plans"],
  ["https://user:password@github.com/path", "https://github.com/settings/billing"],
  ["https://github.com.evil.test/billing", "https://github.com/settings/billing"],
  ["http://github.com/path", "https://github.com/settings/billing"],
  ["invalid", "https://github.com/settings/billing"],
])("allows only the GitHub billing remediation URL %s", (url, expected) => {
  expect(classifyError(from("", { statusCode: 402, url }), "turn").url).toBe(expected);
});

it.each([
  ["EPIPE", "broken-pipe"],
  ["protocol-mismatch", "protocol-mismatch"],
  ["Cannot find module", "module-not-found"],
  ["unrecognized option", "invalid-option"],
  ["unsupported node", "unsupported-runtime"],
  ["EACCES", "permission-denied"],
  ["other", undefined],
])("extracts safe startup hints from %s", (message, hint) => {
  expect(startupIssue(message)).toBe(hint);
});

it.each([
  ["cli-not-found", "cliPath"],
  ["cli-not-executable", "cliPath"],
  ["cli-unsupported-shim", "cliPath"],
  ["node-not-found", "node"],
  ["node-invalid", "node"],
  ["node-unsupported", "node"],
  ["host-exited", "stopped"],
  ["stalled", "stopped"],
  ["timeout", "stopped"],
] as [CopilotErrorKind, keyof typeof DOCS][])("gives %s a setup or recovery action linked to %s", (kind, docs) => {
  const error = classifyError(failure(kind, { nodeVersion: "18.20.4", seconds: 120 }), "connection");
  expect(error).toMatchObject({ kind, docs, actions: expect.arrayContaining(["open-docs"]) });
  if (kind === "node-unsupported") expect(error.message).toMatch(/18\.20\.4.*20\.19.*22\.12/);
  if (kind === "timeout") expect(error.message).toContain("120s");
  if (kind === "stalled") expect(error.message).toContain("2 minutes");
});

it.each(["spawn", "handshake"] as ErrorPhase[])("classifies an early module failure in %s", (phase) => {
  const failure = serializeError(new Error("CLI server exited with code 1\nstderr: Cannot find module /private/token"), phase);
  expect(classifyError(failure, "connection").message).toContain("(module-not-found)");
  expect(classifyError(failure, "connection").message).not.toContain("/private");
});

const headingAnchors = (markdown: string) => [...markdown.matchAll(/^#{1,6} (.+)$/gm)]
  .map(([, heading]) => heading.toLowerCase().replace(/[^a-z0-9 -]/g, "").replace(/ /g, "-"));

const guideLinks = (markdown: string) => [...markdown.matchAll(
  /^<a id="([a-z0-9-]+)"><\/a>\[[^\]\n]+\]\(docs\/troubleshooting\.md#([a-z0-9-]+)\)/gm,
)].map(([, anchor, target]) => ({ anchor, target }));

it("recognizes linked explicit anchors without accepting unlinked or malformed anchors", () => {
  expect(headingAnchors("## Requirements")).toContain("requirements");
  expect(guideLinks([
    '<a id="cli"></a>[CLI](docs/troubleshooting.md#copilot-cli-not-found)',
    '<a id="unlinked"></a>',
    '<a name="wrong"></a>[Wrong](docs/troubleshooting.md#wrong)',
  ].join("\n"))).toEqual([{ anchor: "cli", target: "copilot-cli-not-found" }]);
});

it("links every declared anchor to a README heading or a linked guide section", () => {
  const readme = readFileSync("README.md", "utf8");
  const headings = headingAnchors(readme);
  const links = guideLinks(readme);
  const guideHeadings = headingAnchors(readFileSync("docs/troubleshooting.md", "utf8"));
  for (const { target } of links) expect(guideHeadings).toContain(target);
  for (const [name, anchor] of Object.entries(DOCS)) {
    expect([...headings, ...links.map((link) => link.anchor)]).toContain(anchor);
    expect(docsUrl(name as keyof typeof DOCS)).toMatch(new RegExp(`#${anchor}$`));
  }
});
