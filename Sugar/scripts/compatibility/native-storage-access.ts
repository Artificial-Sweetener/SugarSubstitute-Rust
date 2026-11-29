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
/** Identify mutations to native properties and widget values, and the canvas supplied to a node. */
import ts from 'typescript';
import { nativeMemberKind, receiverNames } from './native-members.js';

type Operation = 'assignment' | 'read descriptor' | 'change descriptor';

/** Identify the mutation of this exact field and distinguish its descriptor from its stored value. */
function storageOperation(access: ts.Node, receiver: ts.Node): Operation | undefined {
  const member =
    ts.isElementAccessExpression(access.parent) && access.parent.argumentExpression === access
      ? access.parent
      : access;
  const parent = member.parent;
  if (
    ts.isBinaryExpression(parent) &&
    parent.left === member &&
    parent.operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
    parent.operatorToken.kind <= ts.SyntaxKind.LastAssignment
  )
    return 'assignment';
  if (
    (ts.isPrefixUnaryExpression(parent) || ts.isPostfixUnaryExpression(parent)) &&
    (parent.operator === ts.SyntaxKind.PlusPlusToken ||
      parent.operator === ts.SyntaxKind.MinusMinusToken)
  )
    return 'assignment';
  if (ts.isDeleteExpression(parent)) return 'change descriptor';
  if (
    !ts.isCallExpression(parent) ||
    parent.arguments[1] !== member ||
    parent.arguments[0] !== receiver ||
    !ts.isPropertyAccessExpression(parent.expression)
  )
    return undefined;
  // The inventory resolves Object and Reflect symbols before passing their literal keys.
  switch (parent.expression.name.text) {
    case 'set':
      return 'assignment';
    case 'getOwnPropertyDescriptor':
      return 'read descriptor';
    case 'defineProperty':
    case 'deleteProperty':
      return 'change descriptor';
    default:
      return undefined;
  }
}

/** Recognize operations on native node and widget storage, including derived node types. */
export function nativeStorageOperation(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  key: string,
  access: ts.Node,
): string | null {
  if (!['value', 'properties', 'setProperty', 'onPropertyChanged'].includes(key)) return null;
  const operation = storageOperation(access, receiver);
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  for (const item of type.isUnionOrIntersection() ? type.types : [type]) {
    const names = receiverNames(item);
    if (key === 'value' && operation && names.has('ComfyWidget'))
      return operation === 'assignment'
        ? 'host widget value write'
        : 'host widget value descriptor';
    if (names.has('ComfyNode')) {
      if (key === 'properties' && operation && operation !== 'read descriptor')
        return 'host node property write';
      if (key === 'setProperty' || key === 'onPropertyChanged') return 'host node property method';
    }
  }
  return null;
}

type MemberAccess = ts.PropertyAccessExpression | ts.ElementAccessExpression;

/** Recognize the canvas supplied by a widget's owning node, including literal bracket access. */
export function canvasAttachment(
  checker: ts.TypeChecker,
  access: MemberAccess,
): { graph: MemberAccess; owner: 'node' | 'application' } | undefined {
  function key(member: MemberAccess): string | undefined {
    if (ts.isPropertyAccessExpression(member)) return member.name.text;
    const type = checker.getTypeAtLocation(member.argumentExpression);
    return type.isStringLiteral() ? type.value : undefined;
  }
  const graph = access.expression;
  if (
    key(access) !== 'canvas' ||
    !(ts.isPropertyAccessExpression(graph) || ts.isElementAccessExpression(graph)) ||
    key(graph) !== 'graph'
  )
    return undefined;
  const source = checker.getNonNullableType(checker.getTypeAtLocation(graph.expression));
  for (const type of source.isUnionOrIntersection() ? source.types : [source]) {
    const names = receiverNames(type);
    if (names.has('ComfyNode')) return { graph, owner: 'node' };
    if (names.has('ComfyApplication') || names.has('ComfyApplicationCanvasHost'))
      return { graph, owner: 'application' };
  }
  return undefined;
}

/** Attribute each read in a native widget's nullish storage fallback to that single operation. */
export function nativeWidgetStorageReads(
  checker: ts.TypeChecker,
  expression: ts.BinaryExpression,
): ts.PropertyAccessExpression[] {
  if (expression.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken) return [];
  const first = expression.left;
  const fallback = expression.right;
  if (
    !ts.isBinaryExpression(first) ||
    first.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken ||
    !ts.isPropertyAccessExpression(first.left) ||
    first.left.name.text !== 'value' ||
    !ts.isPropertyAccessExpression(first.right) ||
    first.right.name.text !== 'last_value' ||
    !ts.isPropertyAccessExpression(fallback) ||
    fallback.name.text !== 'value' ||
    !ts.isPropertyAccessExpression(fallback.expression) ||
    fallback.expression.name.text !== 'options'
  )
    return [];
  const members = [first.left, first.right, fallback.expression];
  const receiver = first.right.expression;
  if (
    !ts.isIdentifier(receiver) ||
    nativeMemberKind(checker, receiver, 'last_value') !== 'host previous widget value'
  )
    return [];
  const widget = checker.getSymbolAtLocation(receiver);
  if (
    !widget ||
    !members.every(
      (member) =>
        ts.isIdentifier(member.expression) &&
        checker.getSymbolAtLocation(member.expression) === widget,
    )
  )
    return [];
  return [...members, fallback];
}
