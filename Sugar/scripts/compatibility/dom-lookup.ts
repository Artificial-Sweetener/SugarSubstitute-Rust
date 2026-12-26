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
/** Resolve alternate calls to browser DOM search methods into the selectors they depend on. */
import ts from 'typescript';
import { relative } from 'node:path';
import {
  cssAtom,
  nativeDomLandmarks,
  exactNativeLandmark,
  productDomLookup,
} from './frontend-host-signatures.js';
import { nativeDomScope } from './native-dom-scope.js';
import { promptEditorRoot, type promptWidgetSelectors } from './prompt-widget-dom.js';
import type { NativeLabels } from './native-labels.js';
import type { Touch } from './collector-touch.js';

const selectors = new Set([
  'querySelector',
  'querySelectorAll',
  'matches',
  'closest',
  'getElementById',
]);
const collections = new Set([
  'getElementsByClassName',
  'getElementsByName',
  'getElementsByTagName',
  'getElementsByTagNameNS',
]);

function literal(checker: ts.TypeChecker, node: ts.Expression): string | undefined {
  const type = checker.getTypeAtLocation(node);
  if (type.isStringLiteral()) return type.value;
  if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
    const left = literal(checker, node.left);
    const right = literal(checker, node.right);
    if (left !== undefined && right !== undefined) return left + right;
  }
  return undefined;
}

function methodName(
  checker: ts.TypeChecker,
  node: ts.Expression,
  seen = new Set<ts.Node>(),
): string | undefined {
  if (seen.has(node)) return;
  seen.add(node);
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node))
    return methodName(checker, node.expression, seen);
  if (ts.isPropertyAccessExpression(node)) return node.name.text;
  if (ts.isElementAccessExpression(node)) return literal(checker, node.argumentExpression);
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'bind'
  )
    return methodName(checker, node.expression.expression, seen);
  if (!ts.isIdentifier(node)) return;
  const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
  if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer)
    return methodName(checker, declaration.initializer, seen);
  if (declaration && ts.isBindingElement(declaration))
    return (declaration.propertyName ?? declaration.name).getText();
}

/** Keep direct CSS selectors with the scope-aware collector. Normalize collections and aliases here. */
function alternateLookups(
  checker: ts.TypeChecker,
  call: ts.CallExpression,
): { argument: ts.Expression; selector?: string }[] {
  let target: ts.Expression = call.expression;
  let args: readonly ts.Expression[] = call.arguments;
  if (ts.isPropertyAccessExpression(target)) {
    const name = target.name.text;
    if (selectors.has(name)) return [];
    if (name === 'call' || name === 'bind') {
      target = target.expression;
      args = args.slice(1);
    } else if (name === 'apply') {
      const reflect = ts.isIdentifier(target.expression) && target.expression.text === 'Reflect';
      const list = args[reflect ? 2 : 1];
      if (!list || !ts.isArrayLiteralExpression(list)) return [];
      target = reflect && args[0] ? args[0] : target.expression;
      args = list.elements;
    } else if (!collections.has(name)) return [];
  }
  const method = methodName(checker, target);
  if (!method || (!selectors.has(method) && !collections.has(method))) return [];
  const argument = args[method === 'getElementsByTagNameNS' ? 1 : 0];
  if (!argument) return [];
  const value = literal(checker, argument);
  if (value === undefined) return [{ argument }];
  if (method === 'getElementsByClassName')
    return value
      .split(/\s+/)
      .filter(Boolean)
      .map((token) => ({ argument, selector: '.' + token }));
  if (method === 'getElementById') return [{ argument, selector: '#' + value }];
  if (method === 'getElementsByName')
    return [{ argument, selector: '[name=' + JSON.stringify(value) + ']' }];
  return [{ argument, selector: value }];
}

interface LookupContext {
  program: ts.Program;
  labels: NativeLabels;
  widgetSelectors: ReturnType<typeof promptWidgetSelectors>;
  authored: ReadonlySet<string>;
  path: string;
  record: (
    node: ts.Node,
    kind: string,
    assumption: string,
    details?: Pick<
      Touch,
      'declaration_owner' | 'native_dependency' | 'scoped_dependency' | 'scope_source'
    >,
  ) => void;
}

/** Attribute direct and indirect DOM searches to the source that chose each selector. */
export function recordDomLookups(node: ts.CallExpression, context: LookupContext): void {
  const { program, labels, widgetSelectors, authored, path, record } = context;
  const checker = program.getTypeChecker();
  const source = node.getSourceFile();

  for (const { argument, selector } of alternateLookups(checker, node)) {
    if (selector && productDomLookup(selector, false)) continue;
    const native_dependency = selector ? exactNativeLandmark(selector) : undefined;
    record(argument, 'DOM lookup', selector ?? argument.getText(source), { native_dependency });
    if (!selector) continue;
    record(argument, 'DOM probe', selector, { native_dependency });
    for (const [kind, landmark] of nativeDomLandmarks(selector)) record(argument, kind, landmark);
    for (const [atom] of selector.matchAll(cssAtom))
      record(argument, 'host selector or token', atom, {
        native_dependency: exactNativeLandmark(atom),
      });
  }
  if (!ts.isPropertyAccessExpression(node.expression)) return;
  const method = node.expression.name.text;
  const argument = node.arguments[0];
  if (
    argument &&
    ['querySelector', 'querySelectorAll', 'getElementById', 'closest', 'matches'].includes(method)
  ) {
    const type = checker.getTypeAtLocation(argument);
    const possibilities = type.isUnion() ? type.types : [type];
    const declaration = type.isStringLiteral()
      ? labels.selectorDeclaration(checker, argument)
      : undefined;
    const selector =
      (ts.isIdentifier(argument) || declaration) && type.isStringLiteral()
        ? JSON.stringify(type.value)
        : argument.getText(source);
    const methodDeclaration = checker.getResolvedSignature(node)?.declaration;
    const browserSelector =
      method !== 'getElementById' &&
      methodDeclaration &&
      program.isSourceFileDefaultLibrary(methodDeclaration.getSourceFile());
    const root = browserSelector && nativeDomScope(program, node.expression.expression);
    const scopedDependencies = new Map<string, string>();
    if (root) {
      const origin = root.lookup.getSourceFile();
      const location = origin.getLineAndCharacterOfPosition(root.lookup.getStart(origin));
      const scope_source =
        relative(process.cwd(), origin.fileName).replaceAll('\\', '/') +
        ':' +
        String(location.line + 1) +
        ':' +
        String(location.character + 1);
      for (const value of possibilities) {
        const literal = value.isStringLiteral();
        const kind = literal ? 'scoped native DOM probe' : 'unresolved scoped native DOM probe';
        const key =
          root.selector +
          ' ' +
          method +
          '(' +
          (literal ? JSON.stringify(value.value) : argument.getText(source)) +
          ')';
        record(argument, kind, key, { scope_source });
        if (literal) scopedDependencies.set(value.value, kind + ' ' + key);
      }
    }
    const widgetSources =
      path.startsWith(promptEditorRoot) && browserSelector
        ? possibilities.map((value) =>
            value.isStringLiteral() ? widgetSelectors(value.value) : [],
          )
        : [];
    if (widgetSources.length && widgetSources.every((origins) => origins.length)) {
      for (const { selector: widgetSelector, declaration: emission } of widgetSources.flat()) {
        const producer = relative(process.cwd(), emission.getSourceFile().fileName).replaceAll(
          '\\',
          '/',
        );
        record(emission, 'prompt editor widget element', widgetSelector);
        record(argument, 'prompt editor widget lookup', widgetSelector, {
          declaration_owner: producer,
        });
        if (declaration)
          record(declaration, 'prompt editor widget lookup', widgetSelector, {
            declaration_owner: producer,
          });
      }
    } else if (
      !possibilities.every(
        (value) =>
          value.isStringLiteral() && productDomLookup(value.value, method === 'getElementById'),
      )
    ) {
      const owner =
        declaration &&
        relative(process.cwd(), declaration.getSourceFile().fileName).replaceAll('\\', '/');
      for (const value of possibilities) {
        if (
          value.isStringLiteral() &&
          !productDomLookup(value.value, method === 'getElementById')
        ) {
          record(
            argument,
            'DOM probe',
            method === 'getElementById' ? 'ID=' + value.value : value.value,
            {
              scoped_dependency: scopedDependencies.get(value.value),
              ...(owner && authored.has(owner)
                ? {
                    declaration_owner: owner,
                    native_dependency: exactNativeLandmark(value.value),
                  }
                : browserSelector
                  ? { native_dependency: exactNativeLandmark(value.value) }
                  : undefined),
            },
          );
        }
      }
      if (declaration && owner && authored.has(owner) && type.isStringLiteral()) {
        const native_dependency = exactNativeLandmark(type.value);
        record(declaration, 'DOM selector declaration', type.value, { native_dependency });
        record(argument, 'DOM lookup', selector, {
          scoped_dependency: scopedDependencies.get(type.value),
          declaration_owner: owner,
          native_dependency,
        });
      } else {
        const native_dependency =
          browserSelector && type.isStringLiteral() ? exactNativeLandmark(type.value) : undefined;
        record(argument, 'DOM lookup', selector, {
          scoped_dependency: type.isStringLiteral()
            ? scopedDependencies.get(type.value)
            : undefined,
          native_dependency,
        });
      }
    }
  }
}
