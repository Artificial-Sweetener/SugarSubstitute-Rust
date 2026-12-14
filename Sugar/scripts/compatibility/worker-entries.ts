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
 * Observe the worker entries the pack starts and what their top level does where it is imported.
 * ComfyUI imports every `.js` file the pack serves into its page, worker entries included, so an
 * entry's module scope runs in the page as well as in its worker. An entry may only declare and
 * install through `installInDedicatedWorker`; anything else it runs at module scope runs in every
 * page that imports it.
 */
import { dirname, relative, resolve } from 'node:path';
import ts from 'typescript';

export interface WorkerObservation {
  node: ts.Node;
  kind:
    | 'worker entry'
    | 'unresolved worker entry'
    | 'worker entry top level'
    | 'worker entry ungated';
  assumption: string;
}

const realmInstaller = 'installInDedicatedWorker';
const realmOwner = 'DedicatedWorkerRealm.ts';

function withoutParentheses(expression: ts.Expression): ts.Expression {
  let inner = expression;
  while (ts.isParenthesizedExpression(inner)) inner = inner.expression;
  return inner;
}

/** Match `new URL(<value>, import.meta.url)`, optionally read through `.href`. */
function moduleRelativeUrl(expression: ts.Expression): ts.Expression | undefined {
  let url = withoutParentheses(expression);
  if (ts.isPropertyAccessExpression(url) && url.name.text === 'href') url = url.expression;
  if (!ts.isNewExpression(url) || url.expression.getText() !== 'URL') return undefined;
  const [value, base] = url.arguments ?? [];
  return value && base?.getText() === 'import.meta.url' ? value : undefined;
}

/** Follow a local helper that builds a module-relative URL from its first parameter. */
function helperUrl(checker: ts.TypeChecker, call: ts.CallExpression): ts.Expression | undefined {
  const [argument] = call.arguments;
  const declaration = checker.getSymbolAtLocation(call.expression)?.valueDeclaration;
  const helper =
    declaration && ts.isVariableDeclaration(declaration) ? declaration.initializer : declaration;
  if (
    !argument ||
    !helper ||
    !(ts.isArrowFunction(helper) || ts.isFunctionDeclaration(helper)) ||
    !helper.body
  )
    return undefined;
  const parameter = helper.parameters[0]?.name.getText();
  const [only, ...rest] = ts.isBlock(helper.body) ? helper.body.statements : [];
  const body = ts.isBlock(helper.body)
    ? only && !rest.length && ts.isReturnStatement(only)
      ? only.expression
      : undefined
    : helper.body;
  const value = body && moduleRelativeUrl(body);
  return value && parameter && value.getText() === parameter ? argument : undefined;
}

/** Name the script a worker construction starts when the compiler can read it as a literal. */
function workerScript(checker: ts.TypeChecker, argument: ts.Expression): string | undefined {
  const inner = withoutParentheses(argument);
  const value =
    moduleRelativeUrl(inner) ??
    (ts.isCallExpression(inner) ? helperUrl(checker, inner) : undefined);
  return value && ts.isStringLiteralLike(value) ? value.text : undefined;
}

/** A call, construction or await outside a nested function or instance member runs on import. */
function runsOnImport(node: ts.Node): boolean {
  if (ts.isClassLike(node))
    return node.members.some(
      (member) =>
        (ts.isClassStaticBlockDeclaration(member) && runsOnImport(member.body)) ||
        (ts.isPropertyDeclaration(member) &&
          !!member.initializer &&
          (ts.getCombinedModifierFlags(member) & ts.ModifierFlags.Static) !== 0 &&
          runsOnImport(member.initializer)),
    );
  if (ts.isFunctionLike(node)) return false;
  if (
    ts.isCallExpression(node) ||
    ts.isNewExpression(node) ||
    ts.isTaggedTemplateExpression(node) ||
    ts.isAwaitExpression(node)
  )
    return true;
  return ts.forEachChild(node, runsOnImport) ?? false;
}

function installs(checker: ts.TypeChecker, statement: ts.Statement): boolean {
  if (!ts.isExpressionStatement(statement)) return false;
  const call = statement.expression;
  if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression)) return false;
  if (call.expression.text !== realmInstaller) return false;
  const symbol = checker.getSymbolAtLocation(call.expression);
  const target =
    symbol && symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
  return !!target?.declarations?.some((declaration) =>
    declaration
      .getSourceFile()
      .fileName.replaceAll('\\', '/')
      .endsWith('/' + realmOwner),
  );
}

/** Report every statement an entry runs on import other than its one realm installation. */
function entryTopLevel(checker: ts.TypeChecker, entry: ts.SourceFile): WorkerObservation[] {
  const found: WorkerObservation[] = [];
  let gated = false;
  for (const statement of entry.statements) {
    if (installs(checker, statement) && !gated) {
      gated = true;
      continue;
    }
    const sideEffectImport = ts.isImportDeclaration(statement) && !statement.importClause;
    if (sideEffectImport || ts.isExpressionStatement(statement) || runsOnImport(statement)) {
      found.push({
        node: statement,
        kind: 'worker entry top level',
        assumption: (statement.getText().split('\n', 1)[0] ?? '').trim(),
      });
    }
  }
  if (!gated) found.push({ node: entry, kind: 'worker entry ungated', assumption: realmInstaller });
  return found;
}

/**
 * Observe one `new Worker(...)` or `new SharedWorker(...)`: the entry it starts, named by its path
 * relative to the working directory, and that entry's top level. An entry checked once is not
 * checked again for another loader.
 */
export function workerObservations(
  program: ts.Program,
  checker: ts.TypeChecker,
  node: ts.NewExpression,
  checked: Set<string>,
): WorkerObservation[] {
  const constructor = node.expression.getText();
  const [argument] = node.arguments ?? [];
  if ((constructor !== 'Worker' && constructor !== 'SharedWorker') || !argument) return [];
  const script = workerScript(checker, argument);
  const loader = node.getSourceFile().fileName;
  const entry =
    script && program.getSourceFile(resolve(dirname(loader), script.replace(/\.js$/, '.ts')));
  if (!entry) return [{ node, kind: 'unresolved worker entry', assumption: argument.getText() }];
  const path = relative(process.cwd(), entry.fileName).replaceAll('\\', '/');
  const started: WorkerObservation = { node, kind: 'worker entry', assumption: path };
  if (checked.has(path)) return [started];
  checked.add(path);
  return [started, ...entryTopLevel(checker, entry)];
}
