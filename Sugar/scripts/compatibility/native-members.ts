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
/** Classify host property reads across direct access, destructuring and reflected keys. */
import ts from 'typescript';

const linkEndpointFields = new Set(['origin_id', 'target_id', 'origin', 'target']);
const settingOperations = new Set([
  'getSettingValue',
  'setSettingValue',
  'addSetting',
  'settingsValues',
]);
const nativeLinkTypes = new Set(['ComfyLink', 'ComfyLinkEndpointRecord']);

/** Identify a native application receiver, including a local alias of the injected app. */
function fromComfyApp(checker: ts.TypeChecker, node: ts.Node, seen: Set<ts.Node>): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  if (
    checker.getNonNullableType(checker.getTypeAtLocation(node)).getSymbol()?.name ===
      'ComfyApplication' ||
    /(?:^|\.#?)(?:app|appRecord|application|comfyApp|host)$/.test(node.getText())
  )
    return true;
  if (ts.isIdentifier(node)) {
    const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer)
      return fromComfyApp(checker, declaration.initializer, seen);
  }
  return false;
}

/** Follow the native app's UI object through local aliases and common record guards. */
function fromComfyUi(checker: ts.TypeChecker, node: ts.Node, seen = new Set<ts.Node>()): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  if (checker.getNonNullableType(checker.getTypeAtLocation(node)).getSymbol()?.name === 'ComfyUi')
    return true;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node))
    return fromComfyUi(checker, node.expression, seen);
  if (ts.isConditionalExpression(node))
    return fromComfyUi(checker, node.whenTrue, seen) || fromComfyUi(checker, node.whenFalse, seen);
  if (
    ts.isObjectBindingPattern(node) &&
    ts.isVariableDeclaration(node.parent) &&
    node.parent.initializer
  )
    return fromComfyUi(checker, node.parent.initializer, seen);
  if (ts.isIdentifier(node)) {
    const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (
      declaration &&
      ts.isBindingElement(declaration) &&
      (declaration.propertyName ?? declaration.name).getText() === 'ui'
    ) {
      const binding = declaration.parent.parent;
      return (
        ts.isVariableDeclaration(binding) &&
        !!binding.initializer &&
        fromComfyApp(checker, binding.initializer, seen)
      );
    }
    return (
      !!declaration &&
      ts.isVariableDeclaration(declaration) &&
      !!declaration.initializer &&
      fromComfyUi(checker, declaration.initializer, seen)
    );
  }
  if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return false;
  const key = ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression;
  if (!(ts.isIdentifier(key) || ts.isStringLiteralLike(key)) || key.text !== 'ui') return false;
  return fromComfyApp(checker, node.expression, seen);
}
const nativeNodeIdentities = new Set(['ComfyNode', 'NativeGraphNode', 'NativeBoundaryNode']);
const nativeSubgraphNodes = new Set([
  'ComfyNode',
  'CubeNode',
  'NativeConversionNode',
  'NativeSubgraphNode',
  'TraversableSubgraphNode',
  'CubeExternalInterfaceNode',
]);

/** Return the host interaction when its receiver or declared property identifies the boundary. */
export function nativeMemberKind(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  name: string,
): string | null {
  if (name === 'settings') return fromComfyUi(checker, receiver) ? 'host UI registry' : null;
  if (settingOperations.has(name)) {
    const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
    const declared = type.getProperty(name);
    if (
      !declared &&
      (type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown))
    )
      return 'host settings operation';
    if (
      declared?.declarations?.some(
        (member) =>
          ts.isInterfaceDeclaration(member.parent) &&
          member.parent.name.text === 'ComfySettingsRegistry',
      )
    )
      return 'host settings operation';
    if (
      ts.isPropertyAccessExpression(receiver) &&
      receiver.name.text === 'settings' &&
      fromComfyUi(checker, receiver.expression)
    )
      return 'host settings operation';
  }
  if (
    !linkEndpointFields.has(name) &&
    !['getLink', 'graph', 'subgraph', 'id', 'widgets', 'name', 'type', 'class_type'].includes(name)
  )
    return null;
  const value = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  const types = value.isUnionOrIntersection() ? value.types : [value];
  for (const type of types) {
    const property = type.getProperty(name);
    const owners =
      property?.declarations?.map((member) =>
        ts.isInterfaceDeclaration(member.parent) ? member.parent.name.text : '',
      ) ?? [];
    const symbol = type.getSymbol()?.name ?? '';
    if (linkEndpointFields.has(name)) {
      const rawEndpoint =
        (name === 'origin_id' || name === 'target_id') &&
        !property &&
        (type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown));
      if (
        rawEndpoint ||
        nativeLinkTypes.has(symbol) ||
        owners.some((owner) => nativeLinkTypes.has(owner))
      )
        return 'host link endpoint';
      continue;
    }
    if (name === 'name') {
      if (
        symbol === 'ComfyWidget' ||
        owners.includes('ComfyWidget') ||
        owners.includes('ComfyNamedWidget')
      )
        return 'host widget identity';
      continue;
    }
    if (name === 'type' || name === 'class_type') {
      if (
        symbol === 'ComfyNode' ||
        owners.includes('ComfyNode') ||
        owners.includes('ComfyNodeClassFields')
      )
        return 'host node class';
      continue;
    }
    if (name === 'widgets') {
      if (
        symbol === 'ComfyNode' ||
        owners.includes('ComfyNode') ||
        owners.includes('ComfyNodeWidgetOwner')
      )
        return 'host node widget list';
      continue;
    }
    if (name === 'id') {
      if (
        nativeNodeIdentities.has(symbol) ||
        owners.some((owner) => nativeNodeIdentities.has(owner))
      )
        return 'host node identity';
      continue;
    }
    if (name === 'getLink') {
      if (
        owners.includes('ComfyGraph') ||
        (!property &&
          (type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)))
      )
        return 'host graph hook';
    } else if (symbol === 'ComfyEditorCanvas' || owners.includes('ComfyEditorCanvas')) {
      return 'host editor canvas';
    } else if (
      name === 'subgraph' &&
      (nativeSubgraphNodes.has(symbol) || owners.some((owner) => nativeSubgraphNodes.has(owner)))
    ) {
      return 'host node attachment';
    }
  }
  return null;
}
