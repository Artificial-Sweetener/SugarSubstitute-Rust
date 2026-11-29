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
/** Recognize positional reads and mutations of persisted Comfy link tuples. */
import ts from 'typescript';

/** True for the raw links collection on a saved workflow, definition or graph. */
function linksCollection(checker: ts.TypeChecker, expression: ts.Expression): boolean {
  if (ts.isConditionalExpression(expression))
    return (
      linksCollection(checker, expression.whenTrue) ||
      linksCollection(checker, expression.whenFalse)
    );
  if (!ts.isPropertyAccessExpression(expression) || expression.name.text !== 'links') return false;
  const receiver = checker.getNonNullableType(checker.getTypeAtLocation(expression.expression));
  return (
    receiver.getSymbol()?.name === 'ComfyGraph' ||
    (!receiver.getProperty('links') &&
      !!(
        receiver.getStringIndexType() || receiver.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)
      ))
  );
}

/** Follow a narrowed raw link, an alias, or the tuple type declared at the host boundary. */
function nativeTuple(
  checker: ts.TypeChecker,
  expression: ts.Expression,
  seen: Set<ts.Node>,
): boolean {
  if (seen.has(expression)) return false;
  seen.add(expression);
  if (ts.isParenthesizedExpression(expression))
    return nativeTuple(checker, expression.expression, seen);
  if (ts.isElementAccessExpression(expression))
    return linksCollection(checker, expression.expression);
  if (!ts.isIdentifier(expression)) return false;
  const declaration = checker.getSymbolAtLocation(expression)?.valueDeclaration;
  if (!declaration || !(ts.isVariableDeclaration(declaration) || ts.isParameter(declaration)))
    return false;
  if (declaration.type && /\b(?:Writable)?ComfyLinkTuple\b/.test(declaration.type.getText()))
    return true;
  if (
    ts.isVariableDeclaration(declaration) &&
    ts.isVariableDeclarationList(declaration.parent) &&
    ts.isForOfStatement(declaration.parent.parent)
  )
    return linksCollection(checker, declaration.parent.parent.expression);
  const initializer = declaration.initializer;
  if (
    initializer &&
    ts.isConditionalExpression(initializer) &&
    ts.isCallExpression(initializer.condition) &&
    initializer.condition.expression.getText() === 'Array.isArray'
  ) {
    return nativeTuple(checker, initializer.whenTrue, seen);
  }
  if (initializer && nativeTuple(checker, initializer, seen)) return true;
  if (
    !ts.isParameter(declaration) ||
    !declaration.type ||
    declaration.type.kind !== ts.SyntaxKind.UnknownKeyword
  )
    return false;
  const fn = declaration.parent;
  return (
    (ts.isFunctionDeclaration(fn) || ts.isMethodDeclaration(fn)) &&
    /(?:serialized|legacy|subgraph|native).*link/i.test(fn.name?.getText() ?? '')
  );
}

/** Match direct offsets, reflected access, destructuring and iteration on a raw link array. */
export function serializedLinkTupleUse(checker: ts.TypeChecker, node: ts.Node): boolean {
  let value: ts.Expression | undefined;
  if (ts.isElementAccessExpression(node)) value = node.expression;
  else if (ts.isVariableDeclaration(node) && ts.isArrayBindingPattern(node.name))
    value = node.initializer;
  else if (ts.isForOfStatement(node)) value = node.expression;
  else if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === 'Reflect' &&
    ['get', 'set'].includes(node.expression.name.text)
  )
    value = node.arguments[0];
  if (!value) return false;
  const type = checker.getNonNullableType(checker.getTypeAtLocation(value));
  if (!checker.isArrayType(type) && !checker.isTupleType(type)) return false;
  return nativeTuple(checker, value, new Set());
}
