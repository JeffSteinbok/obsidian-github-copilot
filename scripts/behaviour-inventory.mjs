import { relative } from "node:path";
import ts from "typescript";

const disclosures = {
  fs: "README.md#filesystem-access",
  child_process: "README.md#process-launch",
  clipboard: "README.md#clipboard-access",
  electron: "README.md#electron-access",
  vault: "README.md#vault-enumeration",
};

const allowed = {
  "src/components/ChatPanel.ts": ["clipboard"],
  "src/components/ErrorCallout.ts": ["clipboard"],
  "src/components/MessageBubble.ts": ["clipboard"],
  "src/services/cliPath.ts": ["fs"],
  "src/services/logger.ts": ["fs"],
  "src/services/SdkBridge.ts": ["fs", "child_process"],
  "src/services/acpSession.ts": ["child_process"],
  "src/services/sdkHost.ts": ["child_process"],
  "src/settings/SettingsTab.ts": ["clipboard"],
  "src/tools/vaultTools.ts": ["fs", "vault"],
};

const modules = new Map([
  ["fs", "fs"], ["fs/promises", "fs"], ["original-fs", "fs"],
  ["original-fs/promises", "fs"], ["child_process", "child_process"],
  // Electron exposes clipboard, shell and remote through its module object.
  ["electron", "electron"], ["electron/main", "electron"],
  ["electron/renderer", "electron"], ["electron/common", "electron"],
  ["@electron/remote", "electron"], ["@electron/remote/main", "electron"],
]);

const vaultMembers = new Set([
  "getMarkdownFiles", "getFiles", "getAllLoadedFiles", "getAllFolders",
  "getRoot", "recurseChildren", "children", "list",
]);

const normalizePath = (path) => path.replaceAll("\\", "/");

export function findBehaviour(file, checker, root) {
  const path = normalizePath(relative(root, file.fileName));
  if (!path.startsWith("src/") || file.isDeclarationFile) return [];

  const findings = [];
  visit(file);
  return findings;

  function visit(node) {
    const specifier = moduleSpecifier(node);
    if (specifier) {
      const name = staticString(specifier);
      if (name === undefined) {
        report(node, "dynamic module load");
      } else {
        const category = modules.get(name.replace(/^node:/, ""));
        if (category) report(node, category);
      }
    }
    if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
      checkMember(node, memberName(node), node.expression);
    }
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      checkMember(node, propertyName(node.propertyName ?? node.name), node.parent);
    }
    ts.forEachChild(node, visit);
  }

  function checkMember(node, name, receiver) {
    if (name === "clipboard") report(node, "clipboard");
    if (!vaultMembers.has(name)) return;
    const symbol = checker.getTypeAtLocation(receiver).getProperty(name);
    if (symbol?.declarations?.some((declaration) =>
      normalizePath(declaration.getSourceFile().fileName).endsWith("/obsidian/obsidian.d.ts"))) {
      report(node, "vault");
    }
  }

  function report(node, category) {
    const disclosure = Object.hasOwn(disclosures, category) ? disclosures[category] : undefined;
    const approved = Object.hasOwn(allowed, path) && allowed[path].includes(category);
    const { line, character } = file.getLineAndCharacterOfPosition(node.getStart(file));
    const description = disclosure
      ? `${category} — ${disclosure}`
      : "module name must be statically resolvable";
    findings.push({ path, line: line + 1, column: character + 1, approved, description });
  }

  function moduleSpecifier(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
        !node.importClause?.isTypeOnly && !node.isTypeOnly) {
      return node.moduleSpecifier;
    }
    if (ts.isImportEqualsDeclaration(node) && !node.isTypeOnly &&
        ts.isExternalModuleReference(node.moduleReference)) {
      return node.moduleReference.expression;
    }
    if (!ts.isCallExpression(node)) return;
    if (node.expression.kind === ts.SyntaxKind.ImportKeyword || isLoader(node.expression)) {
      return node.arguments[0];
    }
    const callee = unwrap(node.expression);
    if (!(ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) ||
        !isLoader(callee.expression)) return;
    const method = memberName(callee);
    if (method === "call" || method === "bind") return node.arguments[1];
    if (method === "apply" && node.arguments[1]) {
      const args = unwrap(node.arguments[1]);
      return ts.isArrayLiteralExpression(args) ? args.elements[0] : args;
    }
  }

  function isLoader(expression, seen = new Set()) {
    expression = unwrap(expression);
    if (seen.has(expression)) return false;
    seen.add(expression);
    if (ts.isCallExpression(expression)) {
      const callee = unwrap(expression.expression);
      if (memberName(callee) === "createRequire") return true;
      if (ts.isIdentifier(callee)) {
        const declaration = checker.getSymbolAtLocation(callee)?.declarations?.[0];
        return declaration && ts.isImportSpecifier(declaration) && declaration.propertyName?.text === "createRequire";
      }
      return (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) &&
        memberName(callee) === "bind" && expression.arguments.length < 2 && isLoader(callee.expression, seen);
    }
    if (["require", "getBuiltinModule"].includes(memberName(expression))) return true;
    if (!ts.isIdentifier(expression)) return false;
    const declaration = checker.getSymbolAtLocation(expression)?.valueDeclaration;
    if (declaration && ts.isBindingElement(declaration)) {
      return ["require", "getBuiltinModule"].includes(propertyName(declaration.propertyName ?? declaration.name));
    }
    const value = constInitializer(declaration);
    return value ? isLoader(value, seen) : false;
  }

  function staticString(expression, seen = new Set()) {
    expression = unwrap(expression);
    if (seen.has(expression)) return undefined;
    const visited = new Set([...seen, expression]);
    if (ts.isStringLiteralLike(expression)) return expression.text;
    if (ts.isIdentifier(expression)) {
      const value = constInitializer(checker.getSymbolAtLocation(expression)?.valueDeclaration);
      return value ? staticString(value, visited) : undefined;
    }
    if (ts.isBinaryExpression(expression) && expression.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      const left = staticString(expression.left, visited);
      const right = staticString(expression.right, visited);
      return left === undefined || right === undefined ? undefined : left + right;
    }
    if (ts.isTemplateExpression(expression)) {
      let value = expression.head.text;
      for (const span of expression.templateSpans) {
        const part = staticString(span.expression, visited);
        if (part === undefined) return undefined;
        value += part + span.literal.text;
      }
      return value;
    }
  }

  function memberName(expression) {
    if (ts.isIdentifier(expression)) return expression.text;
    if (ts.isPropertyAccessExpression(expression)) return expression.name.text;
    if (ts.isElementAccessExpression(expression)) return staticString(expression.argumentExpression);
  }

  function propertyName(name) {
    if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
    if (ts.isComputedPropertyName(name)) return staticString(name.expression);
  }
}

function constInitializer(declaration) {
  if (declaration && ts.isVariableDeclaration(declaration) && declaration.parent.flags & ts.NodeFlags.Const) {
    return declaration.initializer;
  }
}

function unwrap(expression) {
  while (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression) ||
         ts.isTypeAssertionExpression(expression) || ts.isNonNullExpression(expression) ||
         ts.isSatisfiesExpression(expression)) {
    expression = expression.expression;
  }
  return expression;
}

export const behaviourRule = {
  meta: { schema: [], messages: { undisclosed: "Undisclosed use: {{description}}." } },
  create(context) {
    const { program, esTreeNodeToTSNodeMap } = context.sourceCode.parserServices;
    return {
      Program(node) {
        const file = esTreeNodeToTSNodeMap.get(node);
        for (const { line, column, approved, description } of findBehaviour(file, program.getTypeChecker(), context.cwd)) {
          if (!approved) {
            context.report({ loc: { line, column: column - 1 }, messageId: "undisclosed", data: { description } });
          }
        }
      },
    };
  },
};
