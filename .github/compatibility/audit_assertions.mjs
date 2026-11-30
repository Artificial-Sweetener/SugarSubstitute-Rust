/** Locate assertion sites in the current scenario source for the compatibility planning audit. */
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(path.resolve("package.json"));
const ts = require("typescript");
const directory = "tests/comfy_contract/integration";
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
    if (ts.isCallExpression(node) && node.expression.getText(src) === "test") {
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
          const matcher =
            ts.isPropertyAccessExpression(method) &&
            /^to[A-Z]/.test(method.name.text);
          if (
            (matcher &&
              /^expect\s*(?:\.|\()/.test(method.expression.getText(src))) ||
            method.getText(src) === "expectAppearance"
          ) {
            assertions.push({
              line: line(item),
              assertion: item.getText(src).replace(/\s+/g, " ").slice(0, 400),
            });
          }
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
process.stdout.write(JSON.stringify(results));
