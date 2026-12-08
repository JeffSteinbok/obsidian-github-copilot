// After a stable bump, reset manifest-beta.json to the stable version unless
// the beta line is already ahead of it, so BRAT users never get a downgrade.
import { readFileSync, writeFileSync } from "node:fs";

const stableManifest = JSON.parse(readFileSync("manifest.json", "utf8"));
const betaManifest = JSON.parse(readFileSync("manifest-beta.json", "utf8"));
const toParts = (version) => version.replace(/-beta\.\d+$/, "").split(".").map(Number);
const stable = toParts(stableManifest.version);
const betaBase = toParts(betaManifest.version);
const firstDifference = betaBase.findIndex((part, index) => part !== stable[index]);
const betaIsAhead = firstDifference !== -1 && betaBase[firstDifference] > stable[firstDifference];
const version = betaIsAhead ? betaManifest.version : stableManifest.version;
writeFileSync("manifest-beta.json", JSON.stringify({ ...stableManifest, version }, null, 2) + "\n");
