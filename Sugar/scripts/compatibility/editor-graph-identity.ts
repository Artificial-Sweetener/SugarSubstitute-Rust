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
/** Recognize comparisons between the native canvas graph and the application's root graph. */
import ts from 'typescript';

type GraphOrigin = 'ComfyCanvas' | 'ComfyApplication';

function graphOrigin(checker: ts.TypeChecker, receiver: ts.Expression): GraphOrigin | undefined {
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  for (const declaration of type.getProperty('graph')?.declarations ?? []) {
    const parent = declaration.parent;
    if (!ts.isInterfaceDeclaration(parent)) continue;
    const name = parent.name.text;
    if (
      (name === 'ComfyCanvas' || name === 'ComfyApplication') &&
      declaration
        .getSourceFile()
        .fileName.replaceAll('\\', '/')
        .endsWith('/frontend/comfyui/ui/types/graph.ts')
    )
      return name;
  }
}

function readGraph(
  checker: ts.TypeChecker,
  operand: ts.Expression,
  seen = new Set<ts.Node>(),
): GraphOrigin | undefined {
  if (seen.has(operand)) return;
  seen.add(operand);
  if (
    ts.isParenthesizedExpression(operand) ||
    ts.isNonNullExpression(operand) ||
    ts.isAsExpression(operand) ||
    ts.isTypeAssertionExpression(operand)
  )
    return readGraph(checker, operand.expression, seen);
  if (ts.isPropertyAccessExpression(operand))
    return operand.name.text === 'graph' ? graphOrigin(checker, operand.expression) : undefined;
  if (ts.isElementAccessExpression(operand)) {
    const key = checker.getTypeAtLocation(operand.argumentExpression);
    return key.isStringLiteral() && key.value === 'graph'
      ? graphOrigin(checker, operand.expression)
      : undefined;
  }
  if (!ts.isIdentifier(operand)) return;
  const binding = checker.getSymbolAtLocation(operand)?.valueDeclaration;
  if (!binding) return;
  const declaration = ts.isBindingElement(binding) ? binding.parent.parent : binding;
  if (
    !ts.isVariableDeclaration(declaration) ||
    !ts.isVariableDeclarationList(declaration.parent) ||
    !(declaration.parent.flags & ts.NodeFlags.Const) ||
    !declaration.initializer
  )
    return;
  if (ts.isBindingElement(binding)) {
    const name = binding.propertyName ?? binding.name;
    return (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) && name.text === 'graph'
      ? graphOrigin(checker, declaration.initializer)
      : undefined;
  }
  return readGraph(checker, declaration.initializer, seen);
}

/** Match identity checks while leaving ordinary reads and SugarCubes-owned graph objects independent. */
function comparesEditorGraphs(
  program: ts.Program,
  checker: ts.TypeChecker,
  node: ts.Node,
): boolean {
  let left: ts.Expression | undefined;
  let right: ts.Expression | undefined;
  if (
    ts.isBinaryExpression(node) &&
    [
      ts.SyntaxKind.EqualsEqualsEqualsToken,
      ts.SyntaxKind.ExclamationEqualsEqualsToken,
      ts.SyntaxKind.EqualsEqualsToken,
      ts.SyntaxKind.ExclamationEqualsToken,
    ].includes(node.operatorToken.kind)
  ) {
    ({ left, right } = node);
  } else if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === 'is'
  ) {
    const method = checker.getResolvedSignature(node)?.declaration;
    if (
      !method ||
      !program.isSourceFileDefaultLibrary(method.getSourceFile()) ||
      !ts.isInterfaceDeclaration(method.parent) ||
      method.parent.name.text !== 'ObjectConstructor'
    )
      return false;
    [left, right] = node.arguments;
  }
  if (!left || !right) return false;
  const first = readGraph(checker, left);
  if (!first) return false;
  const second = readGraph(checker, right);
  return !!second && second !== first;
}

/** Record only graph and canvas reads, leaving the expression that supplied the application independent. */
function markGraphRead(checker: ts.TypeChecker, operand: ts.Expression, reads: Set<ts.Node>): void {
  if (
    ts.isParenthesizedExpression(operand) ||
    ts.isAsExpression(operand) ||
    ts.isNonNullExpression(operand) ||
    ts.isTypeAssertionExpression(operand)
  ) {
    markGraphRead(checker, operand.expression, reads);
    return;
  }
  if (!ts.isPropertyAccessExpression(operand) && !ts.isElementAccessExpression(operand)) return;
  reads.add(operand);
  const receiver = operand.expression;
  if (
    ts.isPropertyAccessExpression(receiver) &&
    receiver.name.text === 'canvas' &&
    graphOrigin(checker, receiver.expression) === 'ComfyApplication'
  )
    reads.add(receiver);
}

/** Associate reads in the historical presence guard with the same identity comparison. */
export function editorGraphComparison(
  program: ts.Program,
  checker: ts.TypeChecker,
  node: ts.Node,
  reads: Set<ts.Node>,
): boolean {
  if (comparesEditorGraphs(program, checker, node)) {
    if (ts.isBinaryExpression(node)) {
      markGraphRead(checker, node.left, reads);
      markGraphRead(checker, node.right, reads);
    } else if (ts.isCallExpression(node)) {
      for (const arg of node.arguments) markGraphRead(checker, arg, reads);
    }
    return true;
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
  ) {
    let guard = node.left;
    while (ts.isPrefixUnaryExpression(guard) && guard.operator === ts.SyntaxKind.ExclamationToken)
      guard = guard.operand;
    if (
      ts.isPropertyAccessExpression(guard) &&
      readGraph(checker, guard) === 'ComfyCanvas' &&
      comparesEditorGraphs(program, checker, node.right)
    )
      markGraphRead(checker, guard, reads);
  }
  return false;
}
