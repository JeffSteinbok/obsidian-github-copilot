import ts from "typescript";
import { findBehaviour } from "./behaviour-inventory.mjs";

const config = ts.getParsedCommandLineOfConfigFile("tsconfig.json", {}, {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
    throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
  },
});
const program = ts.createProgram(config.fileNames, config.options);
const checker = program.getTypeChecker();

for (const filename of config.fileNames.sort()) {
  for (const { path, line, approved, description } of findBehaviour(program.getSourceFile(filename), checker, process.cwd())) {
    const entry = `${path}:${line} ${description}`;
    if (approved) {
      console.log(entry);
    } else {
      console.error(`Undisclosed use: ${entry}`);
      process.exitCode = 1;
    }
  }
}
