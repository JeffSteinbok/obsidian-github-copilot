import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

const supportedVersion = "19.3.1";
const directScript = /\b(?:ownerDocument|hoistableRoot)\.createElement\("script"\)/g;
const inertScript = /case "script":\s+nextResource = (?:ownerDocument|nextResource)\.createElement\("div"\);[\s\S]*?nextResource\.innerHTML = "<script>\\x3c\/script>";[\s\S]*?break;\s+(?=case "select":)/g;

export const reactDomNoScripts = {
  name: "react-dom-no-scripts",
  setup(build) {
    build.onLoad({ filter: /[/\\]react-dom[/\\]cjs[/\\]react-dom-client\.(?:development|production)\.js$/ }, async ({ path }) => {
      const packagePath = join(dirname(path), "..", "package.json");
      const { version } = JSON.parse(await readFile(packagePath, "utf8"));
      if (version !== supportedVersion) {
        throw new Error(`Review the React DOM script patch for version ${version} (expected ${supportedVersion}).`);
      }

      const source = await readFile(path, "utf8");
      // React has two preinit paths (classic and module), a hoisted JSX path,
      // and a separate inert script path for ordinary JSX.
      if ([...source.matchAll(directScript)].length !== 3 || [...source.matchAll(inertScript)].length !== 1) {
        throw new Error(`Unexpected React DOM script creation code in ${path}.`);
      }

      return {
        contents: source
          .replace(directScript, "rejectScriptElement()")
          .replace(inertScript, 'case "script": rejectScriptElement();\n')
          .concat('\nfunction rejectScriptElement() { throw new Error("Script elements are disabled in the plugin renderer."); }\n'),
        loader: "js",
        watchFiles: [path, packagePath],
      };
    });
  },
};
