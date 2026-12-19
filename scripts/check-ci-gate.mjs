import { pathToFileURL } from "node:url";

export function checkGate(needs) {
  if (needs?.changes?.result !== "success") throw new Error("Change classification did not succeed");
  const { version_only: version, docs_only: docs } = needs.changes.outputs ?? {};
  if (!["true", "false"].includes(version) || !["true", "false"].includes(docs) ||
      (version === "true" && docs === "true")) throw new Error("Invalid change classification");
  const expected = version === "true"
    ? { docs: "skipped", check: "skipped", "community-directory": "skipped", "cli-handshake": "skipped" }
    : docs === "true"
      ? { docs: "success", check: "skipped", "community-directory": "skipped", "cli-handshake": "skipped" }
      : { docs: "success", check: "success", "community-directory": "success", "cli-handshake": "success" };
  for (const [job, result] of Object.entries(expected)) {
    if (needs[job]?.result !== result) throw new Error(`${job} did not report ${result}: ${needs[job]?.result ?? "missing"}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  checkGate(JSON.parse(process.env.RESULTS));
  console.log("Required CI jobs reported expected results");
}
