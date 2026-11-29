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
/** Recognize the native graph capability test across positive and negative guard clauses. */
import ts from 'typescript';
import { nativeGraphHistoryReceiver } from './graph-history-receiver.js';

const nativeGraphs = new Set([
  'NativeTopologyMethods',
  'ObservableNativeSubgraph',
  'NativeCubeSubgraph',
  'ComfyGraph',
]);

interface MethodCheck {
  field: string;
  receiver: ts.Expression;
  access: ts.Expression;
}

function callableField(node: ts.Expression, equality: ts.SyntaxKind): MethodCheck | undefined {
  if (!ts.isBinaryExpression(node) || node.operatorToken.kind !== equality) return;
  const operand = ts.isTypeOfExpression(node.left) ? node.left : node.right;
  const literal = operand === node.left ? node.right : node.left;
  if (
    !ts.isTypeOfExpression(operand) ||
    !ts.isStringLiteral(literal) ||
    literal.text !== 'function'
  )
    return;
  const access = operand.expression;
  if (ts.isPropertyAccessExpression(access))
    return { field: access.name.text, receiver: access.expression, access };
  if (ts.isElementAccessExpression(access) && ts.isStringLiteral(access.argumentExpression))
    return { field: access.argumentExpression.text, receiver: access.expression, access };
}

function graphReceiver(checker: ts.TypeChecker, receiver: ts.Expression): boolean {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  if (
    nativeGraphs.has(type.getSymbol()?.name ?? '') ||
    nativeGraphHistoryReceiver(checker, receiver)
  )
    return true;
  for (let context: ts.Node | undefined = receiver.parent; context; context = context.parent) {
    if (!ts.isFunctionDeclaration(context) && !ts.isMethodDeclaration(context)) continue;
    const predicate = context.type;
    if (
      !predicate ||
      !ts.isTypePredicateNode(predicate) ||
      !predicate.type ||
      predicate.parameterName.getText() !== receiver.getText()
    )
      return false;
    return nativeGraphs.has(checker.getTypeAtLocation(predicate.type).getSymbol()?.name ?? '');
  }
  return false;
}

/** Identify both tested fields on the same native receiver, including a pair in a longer short-circuit expression. */
export function nativeGraphTopologyChecks(
  checker: ts.TypeChecker,
  node: ts.BinaryExpression,
): MethodCheck[] {
  const operator = node.operatorToken.kind;
  if (operator !== ts.SyntaxKind.AmpersandAmpersandToken && operator !== ts.SyntaxKind.BarBarToken)
    return [];
  const equality =
    operator === ts.SyntaxKind.AmpersandAmpersandToken
      ? ts.SyntaxKind.EqualsEqualsEqualsToken
      : ts.SyntaxKind.ExclamationEqualsEqualsToken;
  const left =
    ts.isBinaryExpression(node.left) && node.left.operatorToken.kind === operator
      ? node.left.right
      : node.left;
  const first = callableField(left, equality);
  const second = callableField(node.right, equality);
  return first &&
    second &&
    first.field !== second.field &&
    [first.field, second.field].every((field) => field === 'add' || field === 'remove') &&
    first.receiver.getText() === second.receiver.getText() &&
    graphReceiver(checker, first.receiver)
    ? [first, second]
    : [];
}
