const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

// The CLI also probes gh for credentials, independently of its own keyring.
// All fixture commands (Node, Copilot and the MCP servers) use absolute paths.
// Leave no host directory on PATH, even as a fallback if the stub disappears.
function signedOutEnvironment(home, extra = {}) {
  const bin = fs.mkdtempSync(path.join(home, "offline-bin-"));
  const windows = process.platform === "win32";
  const stub = path.join(bin, windows ? "gh.cmd" : "gh");
  fs.writeFileSync(stub, windows ? "@exit /b 1\r\n" : "#!/bin/sh\nexit 1\n", { flag: "wx", mode: 0o700 });
  const env = {
    ...extra,
    HOME: home, COPILOT_HOME: path.join(home, ".copilot"), PATH: bin,
    GH_CONFIG_DIR: path.join(home, ".config", "gh"),
    COPILOT_DISABLE_KEYTAR: "1", COPILOT_ENTRA_DISABLE_ONEAUTH: "1",
    COPILOT_TELEMETRY_DISABLED: "true",
  };

  // Reject e.g. a temporary path containing a PATH separator before any lookup.
  assert.deepEqual(Object.keys(env).filter(key => key.toUpperCase() === "PATH"), ["PATH"], "Ambiguous PATH");
  assert.deepEqual(env.PATH.split(path.delimiter), [bin], "Invalid stub directory");
  fs.accessSync(stub, fs.constants.X_OK);
  if (!windows) {
    const resolved = execFileSync("/bin/sh", ["-c", "command -v gh"], { env, cwd: home, encoding: "utf8" });
    assert.equal(resolved.trim(), stub, "Expected the inert gh stub first on PATH");
  }
  return env;
}

module.exports = { signedOutEnvironment };
