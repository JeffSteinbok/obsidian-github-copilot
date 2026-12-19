const assert = require("node:assert/strict");
const { signedOutEnvironment } = require("../fixtures/signed-out.cjs");

// Decorate only this instance's bridge. The bundled SDK host still talks to
// the real CLI. Bypass the renderer's sign-in gate only after proving that
// the isolated CLI is signed out. No production setting enables this.
function configureBridge(service, home, baseUrl, agentMode) {
  service.deps.env = {
    HOME: home,
    ...(process.platform === "win32" && {
      USERPROFILE: home, APPDATA: home, LOCALAPPDATA: home, TEMP: home, TMP: home,
    }),
    ...(agentMode && {
      COPILOT_PROVIDER_BASE_URL: baseUrl, COPILOT_MODEL: "gpt-4o", COPILOT_PROVIDER_TYPE: "openai",
    }),
  };
  const opens = [];
  const create = service.deps.createBridge;
  service.deps.createBridge = (nodePath, env, ...args) => {
    // buildChildEnvironment prepends Node's directory (which may also hold gh)
    // and appends system paths. Isolate and check PATH at the spawn boundary.
    const bridge = create(nodePath, signedOutEnvironment(home, env), ...args);
    const call = bridge.call.bind(bridge);
    bridge.call = async (method, ...params) => {
      if (method === "open" && !agentMode) {
        Object.assign(params[0], {
          model: "fixture/gpt-4o",
          github: { capi: { enabled: false } },
          inference: {
            providers: [{ name: "fixture", type: "openai", baseUrl, wireApi: "completions" }],
            models: [{ provider: "fixture", id: "gpt-4o" }],
          },
        });
      }
      const result = await call(method, ...params);
      if (method === "connect") {
        assert.equal(result.authenticated, false, "Expected a signed-out CLI");
        return { ...result, authenticated: true };
      }
      if (method === "open") opens.push({ resume: params[2], id: result });
      return result;
    };
    return bridge;
  };
  return opens;
}

module.exports = { configureBridge };
