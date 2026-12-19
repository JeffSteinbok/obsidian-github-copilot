import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, extname, resolve, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { marked } from "marked";

const disclosureChecks = [
  ["data sent", /prompts, selected text and information read by the agent may flow/i],
  ["vault mode", /read notes without prompting/i],
  ["vault mode", /note changes require approval by default/i],
  ["agent mode", /access files and run shell commands outside Vault-mode restrictions/i],
  ["mcp sign-in", /servers can exchange data with their services/i],
  ["diagnostics", /writes local diagnostic files outside the vault/i],
  ["process launch", /child_process/i],
  ["filesystem access", /`fs`/i],
  ["vault enumeration", /enumerate Markdown notes and folders/i],
  ["clipboard access", /does not read the clipboard/i],
  ["electron access", /does not load Electron/i],
];

function slug(text) {
  return text.toLowerCase().replace(/<[^>]*>/g, "").replace(/[^\p{L}\p{N}_ -]/gu, "").replace(/ /g, "-");
}

function anchors(markdown) {
  const found = new Set();
  const counts = new Map();
  marked.walkTokens(marked.lexer(markdown), (token) => {
    if (token.type === "heading") {
      const base = slug(token.text);
      const count = counts.get(base) ?? 0;
      counts.set(base, count + 1);
      found.add(count ? `${base}-${count}` : base);
    }
    if (token.type === "html") {
      for (const match of token.text.matchAll(/\bid=["']([^"']+)["']/g)) found.add(match[1]);
    }
  });
  return found;
}

export function checkDisclosures(readme) {
  const failures = [];
  for (const [section, pattern] of disclosureChecks) {
    // Privacy topics are bold list items; desktop API disclosures are headings.
    const escaped = section.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = readme.match(new RegExp(`(?:^#{1,6} ${escaped}\\s*$|^- \\*\\*${escaped}:\\*\\*)[\\s\\S]*?(?=^#{1,6} |^- \\*\\*|$(?![\\s\\S]))`, "im"));
    if (!match || !pattern.test(match[0])) failures.push(`Missing privacy disclosure: ${section}`);
  }
  return failures;
}

export function checkLinks(root, files) {
  const errors = [];
  for (const file of files) {
    const source = resolve(root, file);
    const markdown = readFileSync(source, "utf8");
    const hrefs = [];
    marked.walkTokens(marked.lexer(markdown), (token) => {
      if (token.type === "link" || token.type === "image") hrefs.push(token.href);
      if (token.type === "html") {
        for (const match of token.text.matchAll(/\b(?:href|src)=["']([^"']+)["']/g)) hrefs.push(match[1]);
      }
    });
    for (const href of hrefs) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) continue;
      try {
        const [path, fragment] = href.split("#", 2);
        const targetPath = decodeURIComponent(path.split("?")[0]);
        const target = targetPath ? resolve(dirname(source), targetPath) : source;
        if (!existsSync(target)) throw new Error("target does not exist");
        if (fragment && (extname(target).toLowerCase() !== ".md" ||
            !anchors(readFileSync(target, "utf8")).has(decodeURIComponent(fragment)))) throw new Error("anchor does not exist");
      } catch (error) {
        errors.push(`${file}: ${href}: ${error.message}`);
      }
    }
  }
  return errors;
}

function markdownFiles(root, directory) {
  return readdirSync(resolve(root, directory), { withFileTypes: true }).flatMap((entry) => {
    const path = `${directory}/${entry.name}`;
    return entry.isDirectory() ? markdownFiles(root, path) : entry.isFile() && path.endsWith(".md") ? [path] : [];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.cwd();
  const files = ["README.md", "CONTRIBUTING.md", ...markdownFiles(root, "docs")];
  const errors = [...checkDisclosures(readFileSync(resolve(root, "README.md"), "utf8")), ...checkLinks(root, files)];
  if (errors.length) throw new Error(errors.join("\n"));
  console.log(`Validated disclosures and local links in ${files.map((file) => relative(root, resolve(root, file))).join(", ")}`);
}
