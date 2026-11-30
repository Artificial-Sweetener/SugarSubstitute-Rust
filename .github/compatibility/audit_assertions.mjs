/** Locate assertion sites in the current scenario source for the compatibility planning audit. */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(path.resolve("package.json"));
const ts = require("typescript");
const directory = "tests/comfy_contract/integration";

/** Read both the expectation and the matching method where Playwright records its stack frame. */
function expectation(src, call) {
  if (!ts.isCallExpression(call)) return;
  const method = call.expression;
  const matcher =
    ts.isPropertyAccessExpression(method) &&
    /^to[A-Z]/.test(method.name.text) &&
    /^expect\s*(?:\.|\()/.test(method.expression.getText(src));
  if (!matcher && method.getText(src) !== "expectAppearance") return;
  const start = src.getLineAndCharacterOfPosition(call.getStart(src));
  const location = src.getLineAndCharacterOfPosition(
    (matcher ? method.name : method).getStart(src),
  );
  return {
    line: start.line + 1,
    assertion: call.getText(src).replace(/\s+/g, " ").slice(0, 400),
    matcher_line: location.line + 1,
    matcher_column: location.character + 1,
  };
}

/** Parse each distinct source bundled in a Playwright trace once, including executed helpers. */
function traceMatchers(sources) {
  const matches = {};
  for (const [digest, source] of Object.entries(sources)) {
    const src = ts.createSourceFile(
      "scenario.ts",
      source,
      ts.ScriptTarget.Latest,
      true,
    );
    const sites = {};
    const counts = new Map();
    function visit(node) {
      const site = expectation(src, node);
      if (site) {
        sites[site.matcher_line + ":" + site.matcher_column] = site;
        // Async poll failures can point at the awaiting expression instead of the matcher token.
        if (ts.isAwaitExpression(node.parent)) {
          const start = src.getLineAndCharacterOfPosition(
            node.parent.getStart(src),
          );
          sites[start.line + 1 + ":" + (start.character + 1)] = site;
        }
        counts.set(site.assertion, (counts.get(site.assertion) ?? 0) + 1);
      }
      ts.forEachChild(node, visit);
    }
    visit(src);
    for (const site of Object.values(sites))
      site.unique_in_file = counts.get(site.assertion) === 1;
    matches[digest] = sites;
  }
  return matches;
}

if (process.argv.includes("--trace-sources")) {
  process.stdout.write(
    JSON.stringify(traceMatchers(JSON.parse(fs.readFileSync(0, "utf8")))),
  );
} else {
  process.stdout.write(JSON.stringify(scenarioDefinitions()));
}

function scenarioDefinitions() {
  const results = [];
  for (const name of fs
    .readdirSync(directory)
    .filter((entry) => entry.endsWith(".live.ts"))) {
    const file = directory + "/" + name;
    const src = ts.createSourceFile(
      file,
      fs.readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const line = (node) =>
      1 + src.getLineAndCharacterOfPosition(node.getStart(src)).line;
    const helpers = new Map(
      src.statements
        .filter(ts.isFunctionDeclaration)
        .filter((statement) => statement.name)
        .map((statement) => [statement.name.text, statement]),
    );
    function scan(node) {
      if (
        ts.isCallExpression(node) &&
        node.expression.getText(src) === "test"
      ) {
        const callback = node.arguments.at(-1);
        const assertions = [];
        const visited = new Set();
        function visit(item) {
          if (ts.isCallExpression(item)) {
            const method = item.expression;
            if (
              ts.isIdentifier(method) &&
              helpers.has(method.text) &&
              !visited.has(method.text)
            ) {
              visited.add(method.text);
              visit(helpers.get(method.text));
            }
            const site = expectation(src, item);
            if (site) assertions.push(site);
          }
          ts.forEachChild(item, visit);
        }
        if (callback) visit(callback);
        results.push({
          file,
          line: line(node),
          title: node.arguments[0].getText(src),
          assertions,
        });
      }
      ts.forEachChild(node, scan);
    }
    scan(src);
  }
  return results;
}
