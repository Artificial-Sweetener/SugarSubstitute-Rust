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
/** Attribute socket link reads and writes without claiming graph registries and product-owned links. */
import { relative, sep } from 'node:path';
import ts from 'typescript';

const socketTypes = new Set([
  'ComfyInput',
  'ComfyOutput',
  'NativeSocketLinks',
  'NativeInputWidgetBinding',
]);

const nodeSocketOwners = new Set([
  'ComfyNode',
  'CubeNode',
  'NativeGraphNode',
  'CubeExternalInterfaceNode',
  'ConnectableNode',
  'NativeLinkNode',
  'NativeNodeSockets',
]);

const subgraphPortOwners = new Set(['NativeCubeSubgraph', 'NativeSubgraphPorts']);

/** Resolve the host's enclosing node sockets and its independent subgraph definitions. */
export function nativeSocketCollectionKind(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  owners: Set<string>,
): string | null {
  function kind(names: Iterable<string>): string | null {
    for (const name of names) {
      if (nodeSocketOwners.has(name)) return 'host node socket collection';
      if (subgraphPortOwners.has(name)) return 'host subgraph port collection';
    }
    return null;
  }
  const declared = kind(owners);
  if (declared) return declared;
  const visited = new Set<ts.Node>();
  let origin = receiver;
  while (!visited.has(origin)) {
    visited.add(origin);
    if (
      ts.isAsExpression(origin) ||
      ts.isNonNullExpression(origin) ||
      ts.isParenthesizedExpression(origin)
    ) {
      origin = origin.expression;
      continue;
    }
    if (ts.isCallExpression(origin)) {
      const declaration = checker.getResolvedSignature(origin)?.declaration;
      if (
        declaration &&
        ts.isFunctionDeclaration(declaration) &&
        declaration.name?.text === 'nativeNodeSubgraph' &&
        relative(process.cwd(), declaration.getSourceFile().fileName).split(sep).join('/') ===
          'frontend/comfyui/ui/graph/ComfyNodeSubgraph.ts'
      )
        return 'host subgraph port collection';
    }
    if (!ts.isIdentifier(origin)) return null;
    const declaration = checker.getSymbolAtLocation(origin)?.valueDeclaration;
    if (!declaration) return null;
    if (ts.isParameter(declaration) && ts.isIdentifier(declaration.name)) {
      const predicate = declaration.parent.type;
      if (
        !predicate ||
        !ts.isTypePredicateNode(predicate) ||
        !predicate.type ||
        !ts.isIdentifier(predicate.parameterName) ||
        predicate.parameterName.text !== declaration.name.text
      )
        return null;
      return kind([checker.getTypeFromTypeNode(predicate.type).getSymbol()?.name ?? '']);
    }
    if (
      !ts.isVariableDeclaration(declaration) ||
      !ts.isVariableDeclarationList(declaration.parent) ||
      !(declaration.parent.flags & ts.NodeFlags.Const) ||
      !declaration.initializer
    )
      return null;
    origin = declaration.initializer;
  }
  return null;
}

/** Recognize a declared native port or a structurally typed input/output record, through its aliases. */
export function nativeSocketReceiver(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  key: string,
  seen = new Set<ts.Node>(),
): boolean {
  if (seen.has(receiver)) return false;
  seen.add(receiver);
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  const parts = type.isUnionOrIntersection() ? type.types : [type];
  if (
    parts.some(
      (part) =>
        socketTypes.has(part.getSymbol()?.name ?? '') ||
        part
          .getProperty(key)
          ?.declarations?.some(
            (d) => ts.isInterfaceDeclaration(d.parent) && socketTypes.has(d.parent.name.text),
          ),
    )
  )
    return true;
  if (
    ts.isObjectBindingPattern(receiver) &&
    ts.isVariableDeclaration(receiver.parent) &&
    receiver.parent.initializer
  )
    return nativeSocketReceiver(checker, receiver.parent.initializer, key, seen);
  if (
    ts.isParenthesizedExpression(receiver) ||
    ts.isAsExpression(receiver) ||
    ts.isNonNullExpression(receiver)
  )
    return nativeSocketReceiver(checker, receiver.expression, key, seen);
  if (
    !parts.some(
      (part) =>
        !part.getProperty(key) &&
        (part.getStringIndexType() || part.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)),
    )
  )
    return false;
  if (ts.isElementAccessExpression(receiver))
    return /(?:^|\.)(?:inputs|outputs)$/.test(receiver.expression.getText());
  if (!ts.isIdentifier(receiver)) return false;
  if (/^(?:input|output|socket|slot|nativeInput|nativeOutput)$/.test(receiver.text)) return true;
  const decl = checker.getSymbolAtLocation(receiver)?.valueDeclaration;
  return (
    !!decl &&
    ts.isVariableDeclaration(decl) &&
    !!decl.initializer &&
    nativeSocketReceiver(checker, decl.initializer, key, seen)
  );
}

/** Trace record-typed slots back to a native collection even after a filter narrows away their socket type. */
export function nativePortOrigin(
  checker: ts.TypeChecker,
  receiver: ts.Node,
): 'node' | 'subgraph' | null {
  const visited = new Set<ts.Node>();
  function visit(node: ts.Node, collection: boolean): ReturnType<typeof nativePortOrigin> {
    if (
      ts.isObjectBindingPattern(node) &&
      ts.isVariableDeclaration(node.parent) &&
      node.parent.initializer
    )
      return visit(node.parent.initializer, collection);
    if (visited.has(node)) return null;
    visited.add(node);
    if (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isNonNullExpression(node)
    )
      return visit(node.expression, collection);
    if (ts.isIdentifier(node)) {
      const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
      if (!declaration) return null;
      if (
        ts.isVariableDeclaration(declaration) &&
        declaration.initializer &&
        ts.isVariableDeclarationList(declaration.parent) &&
        declaration.parent.flags & ts.NodeFlags.Const
      )
        return visit(declaration.initializer, collection);
      if (
        !collection &&
        ts.isVariableDeclaration(declaration) &&
        ts.isVariableDeclarationList(declaration.parent) &&
        ts.isForOfStatement(declaration.parent.parent) &&
        declaration.parent.flags & ts.NodeFlags.Const
      )
        return visit(declaration.parent.parent.expression, true);
      if (!collection && ts.isParameter(declaration)) {
        const callback = declaration.parent;
        const call = callback.parent;
        if (
          (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) &&
          declaration === callback.parameters[0] &&
          ts.isCallExpression(call) &&
          call.arguments[0] === callback &&
          ts.isPropertyAccessExpression(call.expression) &&
          ['find', 'findIndex', 'filter', 'map', 'flatMap', 'some', 'every', 'forEach'].includes(
            call.expression.name.text,
          )
        )
          return visit(call.expression.expression, true);
      }
    }
    if (!collection)
      return ts.isElementAccessExpression(node) ? visit(node.expression, true) : null;
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken &&
      ts.isArrayLiteralExpression(node.right) &&
      node.right.elements.length === 0
    )
      return visit(node.left, true);
    if (!ts.isCallExpression(node)) return null;
    const signature = checker.getResolvedSignature(node)?.declaration;
    if (!signature) return null;
    if (
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === 'filter' &&
      signature.getSourceFile().hasNoDefaultLib
    )
      return visit(node.expression.expression, true);
    if (!ts.isFunctionDeclaration(signature)) return null;
    const path = relative(process.cwd(), signature.getSourceFile().fileName).split(sep).join('/');
    const fn = signature.name?.text ?? '';
    if (
      path === 'frontend/comfyui/ui/graph/ComfyNodeSockets.ts' &&
      [
        'comfyNodeInputs',
        'comfyNodeOutputs',
        'checkedComfyNodeInputs',
        'optionalComfyNodeInputs',
        'optionalComfyNodeOutputs',
      ].includes(fn)
    )
      return 'node';
    if (
      path === 'frontend/comfyui/ui/graph/ComfySubgraphPorts.ts' &&
      ['comfySubgraphInputs', 'comfySubgraphOutputs'].includes(fn)
    )
      return 'subgraph';
    return null;
  }
  return visit(receiver, false);
}
