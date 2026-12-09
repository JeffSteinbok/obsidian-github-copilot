import { relative } from "node:path";
import ts from "typescript";

const disclosures = {
  fs: "README.md#filesystem-access",
  child_process: "README.md#process-launch",
  clipboard: "README.md#clipboard-access",
  vault: "README.md#vault-enumeration",
};

const allowed = {
  "src/components/ErrorCallout.tsx": ["clipboard"],
  "src/components/MessageBubble.tsx": ["clipboard"],
  "src/services/cliPath.ts": ["fs"],
  "src/services/logger.ts": ["fs"],
  "src/services/SdkBridge.ts": ["fs", "child_process"],
  "src/services/sdkHost.ts": ["child_process"],
  "src/tools/vaultTools.ts": ["fs", "vault"],
};

const config = ts.getParsedCommandLineOfConfigFile("tsconfig.json", {}, {
  ...ts.sys,
  onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
    throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n"));
  },
});
const program = ts.createProgram(config.fileNames, config.options);
const checker = program.getTypeChecker();
const vaultMembers = new Set([
  "getMarkdownFiles", "getFiles", "getAllLoadedFiles", "getAllFolders",
  "getRoot", "recurseChildren", "children", "list",
]);

for (const filename of config.fileNames.sort()) {
  const file = program.getSourceFile(filename);
  const path = relative(process.cwd(), filename).replaceAll("\\", "/");
  if (!path.startsWith("src/") || file.isDeclarationFile) continue;
  visit(file);

  function visit(node) {
    const moduleName = runtimeModule(node);
    const builtin = /^(?:node:)?(fs(?:\/promises)?|child_process)$/.exec(moduleName ?? "")?.[1];
    if (builtin) report(node, builtin.split("/")[0]);

    // Look at property symbols so aliases, bracket access and destructuring
    // are covered without counting DOM children or unrelated list methods.
    if (ts.isPropertyAccessExpression(node)) checkMember(node, node.name.text, checker.getSymbolAtLocation(node.name));
    if (ts.isElementAccessExpression(node) && ts.isStringLiteralLike(node.argumentExpression)) {
      const name = node.argumentExpression.text;
      checkMember(node, name, checker.getTypeAtLocation(node.expression).getProperty(name));
    }
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const name = node.propertyName ?? node.name;
      if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) {
        checkMember(node, name.text, checker.getTypeAtLocation(node.parent).getProperty(name.text));
      }
    }
    ts.forEachChild(node, visit);
  }

  function checkMember(node, name, symbol) {
    if (name === "clipboard") report(node, "clipboard");
    if (vaultMembers.has(name) && symbol?.declarations?.some((declaration) =>
      declaration.getSourceFile().fileName.replaceAll("\\", "/").endsWith("/obsidian/obsidian.d.ts"))) {
      report(node, "vault");
    }
  }

  function report(node, category) {
    const line = file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;
    const approved = Object.hasOwn(allowed, path) && allowed[path].includes(category);
    const entry = `${path}:${line} ${category} — ${disclosures[category]}`;
    if (approved) {
      console.log(entry);
    } else {
      console.error(`Undisclosed use: ${entry}`);
      process.exitCode = 1;
    }
  }
}

function runtimeModule(node) {
  if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      !node.importClause?.isTypeOnly && !node.isTypeOnly && node.moduleSpecifier &&
      ts.isStringLiteralLike(node.moduleSpecifier)) {
    return node.moduleSpecifier.text;
  }
  if (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly &&
      ts.isExternalModuleReference(node.moduleReference) &&
      ts.isStringLiteralLike(node.moduleReference.expression)) {
    return node.moduleReference.expression.text;
  }
  if (ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === "require")) &&
      node.arguments[0] && ts.isStringLiteralLike(node.arguments[0])) {
    return node.arguments[0].text;
  }
}
