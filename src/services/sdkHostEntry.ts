import { startHost } from "./sdkHost";

startHost({
  input: process.stdin,
  output: process.stdout,
  Client: () => import("@microsoft/copilot-sdk"),
  exit: (code) => process.exit(code),
});
