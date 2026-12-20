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
      name === 'CubeAuthoringCanvas' &&
      declaration
        .getSourceFile()
        .fileName.replaceAll('\\', '/')
        .endsWith('/frontend/comfyui/ui/cube/ComfyCubeAuthoringAdapter.ts')
    )
      return 'ComfyCanvas';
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

/** Resolve the adapter declaration so aliases keep their origin and namesakes stay local. */
function ownedGraphRead(checker: ts.TypeChecker, call: ts.CallExpression): GraphOrigin | undefined {
  const declaration = checker.getResolvedSignature(call)?.declaration;
  if (!declaration || !ts.isFunctionDeclaration(declaration)) return;
  const file = declaration.getSourceFile().fileName.replaceAll('\\', '/');
  const name = declaration.name?.text;
  if (
    name === 'optionalComfyApplicationGraph' &&
    file.endsWith('/frontend/comfyui/ui/core/ComfyApplicationGraph.ts')
  )
    return 'ComfyApplication';
  if (
    name === 'displayedComfyCanvasGraph' &&
    file.endsWith('/frontend/comfyui/ui/graph/ComfyActiveGraph.ts')
  )
    return 'ComfyCanvas';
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
  if (ts.isCallExpression(operand) && operand.arguments.length === 1)
    return ownedGraphRead(checker, operand);
  if (ts.isPropertyAccessExpression(operand))
    return operand.name.text === 'graph' ? graphOrigin(checker, operand.expression) : undefined;
  if (ts.isElementAccessExpression(operand)) {
    const key = checker.getTypeAtLocation(operand.argumentExpression);
    return key.isStringLiteral() && key.value === 'graph'
      ? graphOrigin(checker, operand.expression)
      : undefined;
  }
  if (ts.isCallExpression(operand) && operand.arguments.length >= 2) {
    const method = checker.getResolvedSignature(operand)?.declaration;
    const space = method?.parent;
    if (
      method &&
      ts.isFunctionDeclaration(method) &&
      method.name?.text === 'get' &&
      method.getSourceFile().hasNoDefaultLib &&
      space &&
      ts.isModuleBlock(space) &&
      ts.isModuleDeclaration(space.parent) &&
      space.parent.name.text === 'Reflect'
    ) {
      const [target, field] = operand.arguments;
      const key = field && checker.getTypeAtLocation(field);
      if (target && key?.isStringLiteral() && key.value === 'graph')
        return graphOrigin(checker, target);
    }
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

/** Locate the canvas fallback even when the caller supplied an explicit graph first. */
export function usesCanvasGraphFallback(checker: ts.TypeChecker, node: ts.Node): boolean {
  if (
    !ts.isBinaryExpression(node) ||
    node.operatorToken.kind !== ts.SyntaxKind.QuestionQuestionToken
  )
    return false;
  let candidate = node.left;
  while (
    ts.isBinaryExpression(candidate) &&
    candidate.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
  )
    candidate = candidate.right;
  return readGraph(checker, candidate) === 'ComfyCanvas';
}

/** Trace a canvas record through a local alias when its host supplies no declared graph type. */
function dynamicCanvas(
  checker: ts.TypeChecker,
  receiver: ts.Expression,
  seen = new Set<ts.Node>(),
): boolean {
  if (graphOrigin(checker, receiver) === 'ComfyCanvas') return true;
  if (!ts.isIdentifier(receiver) || seen.has(receiver)) return false;
  seen.add(receiver);
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  if (type.getProperty('graph') || !type.getStringIndexType()) return false;
  if (receiver.text === 'canvas') return true;
  const declaration = checker.getSymbolAtLocation(receiver)?.valueDeclaration;
  return (
    !!declaration &&
    ts.isVariableDeclaration(declaration) &&
    !!declaration.initializer &&
    ts.isVariableDeclarationList(declaration.parent) &&
    !!(declaration.parent.flags & ts.NodeFlags.Const) &&
    dynamicCanvas(checker, declaration.initializer, seen)
  );
}

/** Unwrap the record read before comparing its receiver with the validated receiver. */
function graphReceiver(checker: ts.TypeChecker, read: ts.Expression): ts.Expression | undefined {
  while (
    ts.isParenthesizedExpression(read) ||
    ts.isAsExpression(read) ||
    ts.isNonNullExpression(read)
  )
    read = read.expression;
  if (ts.isPropertyAccessExpression(read) && read.name.text === 'graph') return read.expression;
  if (ts.isElementAccessExpression(read)) {
    const key = checker.getTypeAtLocation(read.argumentExpression);
    if (key.isStringLiteral() && key.value === 'graph') return read.expression;
  }
}

/** Identify a native canvas graph that the adapter validates then reads again. */
export function validatesCanvasGraph(
  checker: ts.TypeChecker,
  node: ts.ConditionalExpression,
): boolean {
  const guard = node.condition;
  if (!ts.isCallExpression(guard) || guard.arguments.length !== 1) return false;
  const method = checker.getResolvedSignature(guard)?.declaration;
  if (
    !method ||
    !ts.isFunctionDeclaration(method) ||
    method.name?.text !== 'isRecord' ||
    !method
      .getSourceFile()
      .fileName.replaceAll('\\', '/')
      .endsWith('/frontend/comfyui/ui/types/common.ts')
  )
    return false;
  const candidate = guard.arguments[0];
  if (!candidate) return false;
  const receiver = graphReceiver(checker, candidate);
  const returned = graphReceiver(checker, node.whenTrue);
  return (
    !!receiver &&
    !!returned &&
    receiver.getText() === returned.getText() &&
    dynamicCanvas(checker, receiver)
  );
}
