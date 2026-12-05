//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026  Artificial Sweetener and contributors
//
//    This program is free software: you can redistribute it and/or modify
//    it under the terms of the GNU Affero General Public License as published by
//    the Free Software Foundation, either version 3 of the License, or
//    (at your option) any later version.
//
//    This program is distributed in the hope that it will be useful,
//    but WITHOUT ANY WARRANTY; without even the implied warranty of
//    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
//    GNU Affero General Public License for more details.
//
//    You should have received a copy of the GNU Affero General Public License
//    along with this program.  If not, see <https://www.gnu.org/licenses/>.
/**
 * Find the browser-engine surfaces each installed-host scenario reaches.
 *
 * A scenario reaches a surface when its body, or any scenario helper it calls, renders pixels,
 * reads layout or computed style, types or composes text, moves focus, drives the pointer, uses
 * the clipboard or a file picker, or reloads the page. Those are the places Chromium and Firefox
 * have differed for SugarCubes; the scenarios that reach none run in Chromium only.
 */
import ts from 'typescript';
import path from 'node:path';

const SUGAR = path.resolve(import.meta.dirname, '../..');
// The scenario folder is an argument so the analysis can be proven on fixture specs.
const INTEGRATION = path.resolve(
  process.argv[2] ?? path.join(SUGAR, 'tests/comfy_contract/integration'),
);
const SCENARIO_CODE = path.dirname(INTEGRATION) + path.sep;
const TEST_EXPORT = path.join(SCENARIO_CODE, 'support/LiveComfy.ts');

/** Member and global names whose behaviour belongs to the browser engine. */
const NAMED_SURFACES = new Map<string, string>(
  Object.entries({
    toHaveScreenshot: 'appearance',
    screenshot: 'appearance',
    getImageData: 'appearance',
    toDataURL: 'appearance',
    getBoundingClientRect: 'layout',
    getClientRects: 'layout',
    boundingBox: 'layout',
    elementFromPoint: 'layout',
    elementsFromPoint: 'layout',
    offsetWidth: 'layout',
    offsetHeight: 'layout',
    offsetTop: 'layout',
    offsetLeft: 'layout',
    clientWidth: 'layout',
    clientHeight: 'layout',
    scrollWidth: 'layout',
    scrollHeight: 'layout',
    scrollTop: 'layout',
    scrollLeft: 'layout',
    scrollIntoView: 'layout',
    scrollIntoViewIfNeeded: 'layout',
    scrollBy: 'layout',
    scrollTo: 'layout',
    toBeInViewport: 'layout',
    getComputedStyle: 'style',
    toHaveCSS: 'style',
    getAnimations: 'style',
    matchMedia: 'style',
    keyboard: 'text input',
    insertText: 'text input',
    pressSequentially: 'text input',
    fill: 'text input',
    press: 'text input',
    getSelection: 'text input',
    execCommand: 'text input',
    createRange: 'text input',
    KeyboardEvent: 'text input',
    InputEvent: 'text input',
    CompositionEvent: 'text input',
    toBeFocused: 'focus',
    activeElement: 'focus',
    focus: 'focus',
    blur: 'focus',
    hasFocus: 'focus',
    mouse: 'pointer',
    dragTo: 'pointer',
    hover: 'pointer',
    tap: 'pointer',
    dblclick: 'pointer',
    PointerEvent: 'pointer',
    MouseEvent: 'pointer',
    WheelEvent: 'pointer',
    DragEvent: 'pointer',
    DataTransfer: 'pointer',
    clipboard: 'clipboard',
    ClipboardEvent: 'clipboard',
    setInputFiles: 'file picker',
    reload: 'page load',
    goto: 'page load',
    goBack: 'page load',
  }),
);

/** Names that are only engine surfaces when called, because the same names are common data fields. */
const CALLED_SURFACES = new Map([['type', 'text input']]);

const LITERAL_SURFACES = new Map([['filechooser', 'file picker']]);

interface Surface {
  kind: string;
  via: string;
}

interface Reach {
  surfaces: Surface[];
  helpers: { body: ts.Node; via: string }[];
}

interface Declaration {
  file: string;
  line: number;
  tags: string[];
  surfaces: Surface[];
}

const config = ts.getParsedCommandLineOfConfigFile(
  path.join(SUGAR, 'tsconfig.tests.json'),
  {},
  { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => fail(d.messageText) },
);
if (!config) fail('tsconfig.tests.json could not be read');
const specs = ts.sys
  .readDirectory(INTEGRATION, ['.ts'], undefined, ['**/*.live.ts'])
  .map((file) => path.resolve(file));
const program = ts.createProgram(specs, config.options);
const checker = program.getTypeChecker();
const reaches = new Map<ts.Node, Reach>();

function fail(message: string | ts.DiagnosticMessageChain): never {
  throw new Error(ts.flattenDiagnosticMessageText(message, '\n'));
}

function location(node: ts.Node): string {
  const source = node.getSourceFile();
  const { line } = source.getLineAndCharacterOfPosition(node.getStart(source));
  return `${path.relative(SUGAR, source.fileName).replaceAll('\\', '/')}:${line + 1}`;
}

/** The scenario helper a reference runs, when it is a function written in the scenario code. */
function helperBody(reference: ts.Node): ts.Node | undefined {
  let symbol = checker.getSymbolAtLocation(reference);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  for (const declaration of symbol?.declarations ?? []) {
    if (!path.resolve(declaration.getSourceFile().fileName).startsWith(SCENARIO_CODE)) continue;
    if (ts.isFunctionLike(declaration) && 'body' in declaration && declaration.body)
      return declaration;
    const initializer =
      ts.isVariableDeclaration(declaration) || ts.isPropertyAssignment(declaration)
        ? declaration.initializer
        : undefined;
    if (initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer)))
      return initializer;
  }
  return undefined;
}

/** Whether a name reads a member of an object, as `page.mouse` or `{ keyboard } = page` do. */
function isMemberName(node: ts.Identifier | ts.PrivateIdentifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node;
  return (
    ts.isBindingElement(parent) &&
    ts.isObjectBindingPattern(parent.parent) &&
    (parent.propertyName ?? parent.name) === node
  );
}

/** Whether a bare name refers to a browser global rather than a variable of the scenario code. */
function isEngineGlobal(node: ts.Identifier | ts.PrivateIdentifier): boolean {
  const declarations = checker.getSymbolAtLocation(node)?.declarations ?? [];
  return (
    declarations.length > 0 &&
    declarations.every((declaration) => declaration.getSourceFile().isDeclarationFile)
  );
}

/** The surfaces a function body names itself and the scenario helpers it refers to. */
function ownReach(root: ts.Node): Reach {
  const known = reaches.get(root);
  if (known) return known;
  const reach: Reach = { surfaces: [], helpers: [] };
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node)) {
      const name = node.text;
      const member = isMemberName(node);
      const called =
        member &&
        ts.isCallExpression(node.parent.parent) &&
        node.parent.parent.expression === node.parent;
      const kind =
        member || isEngineGlobal(node)
          ? (NAMED_SURFACES.get(name) ?? (called ? CALLED_SURFACES.get(name) : undefined))
          : undefined;
      if (kind) reach.surfaces.push({ kind, via: `${name} at ${location(node)}` });
      const helper = helperBody(node);
      if (helper && helper !== root)
        reach.helpers.push({ body: helper, via: `${name} at ${location(node)}` });
    } else if (ts.isStringLiteralLike(node)) {
      const kind = LITERAL_SURFACES.get(node.text);
      if (kind) reach.surfaces.push({ kind, via: `'${node.text}' at ${location(node)}` });
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(root, visit);
  reaches.set(root, reach);
  return reach;
}

/** Every surface a scenario reaches, with the first call path that reaches each one. */
function surfacesOf(scenario: ts.Node): Surface[] {
  const found = new Map<string, Surface>();
  const visited = new Set<ts.Node>([scenario]);
  const queue: { body: ts.Node; path: string }[] = [{ body: scenario, path: '' }];
  for (let next = queue.shift(); next; next = queue.shift()) {
    const reach = ownReach(next.body);
    for (const surface of reach.surfaces)
      if (!found.has(surface.kind))
        found.set(surface.kind, { kind: surface.kind, via: next.path + surface.via });
    for (const helper of reach.helpers)
      if (!visited.has(helper.body)) {
        visited.add(helper.body);
        queue.push({ body: helper.body, path: `${next.path}${helper.via} -> ` });
      }
  }
  return [...found.values()].sort((a, b) => a.kind.localeCompare(b.kind));
}

/** Whether a name is the shared scenario fixture or a spec's extension of it. */
function isScenarioFunction(name: ts.Identifier): boolean {
  let symbol = checker.getSymbolAtLocation(name);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  const declaration = symbol?.valueDeclaration;
  if (!declaration || !ts.isVariableDeclaration(declaration)) return false;
  if (path.resolve(declaration.getSourceFile().fileName) === TEST_EXPORT)
    return declaration.name.getText() === 'test';
  // A spec may extend the shared fixture with its own (`installed.extend({...})`).
  const initializer = declaration.initializer;
  return (
    !!initializer &&
    ts.isCallExpression(initializer) &&
    ts.isPropertyAccessExpression(initializer.expression) &&
    initializer.expression.name.text === 'extend' &&
    ts.isIdentifier(initializer.expression.expression) &&
    isScenarioFunction(initializer.expression.expression)
  );
}

function declaredTags(details: ts.Expression | undefined): string[] {
  if (!details || !ts.isObjectLiteralExpression(details)) return [];
  const tag = details.properties.find(
    (property): property is ts.PropertyAssignment =>
      ts.isPropertyAssignment(property) && property.name.getText() === 'tag',
  )?.initializer;
  const values = tag && ts.isArrayLiteralExpression(tag) ? [...tag.elements] : tag ? [tag] : [];
  return values.filter(ts.isStringLiteralLike).map((value) => value.text);
}

const declarations: Declaration[] = [];
for (const spec of specs) {
  const source = program.getSourceFile(spec);
  if (!source) fail(`${spec} is not part of the scenario program`);
  const visit = (node: ts.Node): void => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      isScenarioFunction(node.expression)
    ) {
      const body = node.arguments.at(-1);
      if (!body || !(ts.isArrowFunction(body) || ts.isFunctionExpression(body)))
        fail(`${location(node)} declares a scenario without a body`);
      declarations.push({
        file: path.relative(INTEGRATION, spec).replaceAll('\\', '/'),
        line: source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1,
        tags: declaredTags(node.arguments.length > 2 ? node.arguments[1] : undefined),
        surfaces: surfacesOf(body),
      });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
}
process.stdout.write(JSON.stringify(declarations, null, 2) + '\n');
