import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

export function verifyReleaseChecks(runs, checkPages, statuses, ownJobs) {
  const requiredWorkflows = ["CI", "Obsidian smoke test", "Copilot end-to-end"];
  const relevantRuns = runs.workflow_runs.filter((run) => requiredWorkflows.includes(run.name));
  for (const name of requiredWorkflows) {
    if (!relevantRuns.some((run) => run.name === name)) {
      throw new Error(`Missing main push workflow: ${name}`);
    }
  }
  if (relevantRuns.some((run) => run.status !== "completed" || run.conclusion !== "success")) {
    throw new Error("A main push workflow is pending or did not succeed");
  }

  const ownIds = new Set(ownJobs.jobs.map((job) => job.id));
  const checks = checkPages.flatMap((page) => page.check_runs).filter((check) => !ownIds.has(check.id));
  if (!checks.length || checks.some((check) => check.status !== "completed" || check.conclusion !== "success")) {
    throw new Error("A main check is missing, pending, or did not succeed");
  }
  if (statuses.statuses.some((status) => status.state !== "success")) {
    throw new Error("A main commit status is pending or did not succeed");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [runs, checks, statuses, jobs] = process.argv.slice(2).map((path) =>
    JSON.parse(readFileSync(path, "utf8"))
  );
  verifyReleaseChecks(runs, checks, statuses, jobs);
}
