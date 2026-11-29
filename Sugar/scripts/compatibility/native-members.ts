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
import { nativeSocketReceiver } from './socket-link-receiver.js';
import { nativeGraphHistoryReceiver } from './graph-history-receiver.js';

const linkEndpointFields = new Set([
  'origin_id',
  'target_id',
  'origin_slot',
  'target_slot',
  'origin',
  'target',
]);
const settingOperations = new Set([
  'getSettingValue',
  'setSettingValue',
  'addSetting',
  'settingsValues',
]);
const nodeGeometryFields = new Set([
  'pos',
  'setPos',
  'size',
  'renderingSize',
  'setSize',
  'onResize',
]);
const nativeGraphNodeTypes = new Set([
  'ComfyNode',
  'NativeGraphNode',
  'CubeNode',
  'OverrideGraphNode',
  'WritableImportNode',
]);
const widgetPresentationFlags = new Set(['advanced', 'hidden', 'disabled']);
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
  if (
    ts.isObjectBindingPattern(node) &&
    ts.isVariableDeclaration(node.parent) &&
    node.parent.initializer
  )
    return fromComfyApp(checker, node.parent.initializer, seen);
  if (ts.isIdentifier(node)) {
    const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer)
      return fromComfyApp(checker, declaration.initializer, seen);
  }
  return false;
}

/** Follow the native app's canvas or UI object through local aliases and common record guards. */
function fromComfyField(
  checker: ts.TypeChecker,
  node: ts.Node,
  field: 'ui' | 'canvas',
  seen = new Set<ts.Node>(),
): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  if (
    checker.getNonNullableType(checker.getTypeAtLocation(node)).getSymbol()?.name ===
    (field === 'ui' ? 'ComfyUi' : 'ComfyCanvas')
  )
    return true;
  if (
    field === 'canvas' &&
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'requireRecord' &&
    node.arguments[0]
  )
    return fromComfyField(checker, node.arguments[0], field, seen);
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node))
    return fromComfyField(checker, node.expression, field, seen);
  if (ts.isConditionalExpression(node))
    return (
      fromComfyField(checker, node.whenTrue, field, seen) ||
      fromComfyField(checker, node.whenFalse, field, seen)
    );
  if (
    ts.isObjectBindingPattern(node) &&
    ts.isVariableDeclaration(node.parent) &&
    node.parent.initializer
  )
    return fromComfyField(checker, node.parent.initializer, field, seen);
  if (ts.isIdentifier(node)) {
    const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (
      declaration &&
      ts.isBindingElement(declaration) &&
      (declaration.propertyName ?? declaration.name).getText() === field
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
      fromComfyField(checker, declaration.initializer, field, seen)
    );
  }
  if (!ts.isPropertyAccessExpression(node) && !ts.isElementAccessExpression(node)) return false;
  const key = ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression;
  if (!(ts.isIdentifier(key) || ts.isStringLiteralLike(key)) || key.text !== field) return false;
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

/** Follow an injected manager or workflow registry through the host field, an owned reader or a local alias. */
function fromWorkspaceRegistry(
  checker: ts.TypeChecker,
  node: ts.Node,
  field: 'extensionManager' | 'workflow',
  seen = new Set<ts.Node>(),
): boolean {
  if (seen.has(node)) return false;
  seen.add(node);
  const type = checker.getNonNullableType(checker.getTypeAtLocation(node));
  const ownType = field === 'extensionManager' ? 'ComfyExtensionServices' : 'ComfyWorkflowRegistry';
  if (type.getSymbol()?.name === ownType) return true;
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isNonNullExpression(node))
    return fromWorkspaceRegistry(checker, node.expression, field, seen);
  if (ts.isConditionalExpression(node))
    return (
      fromWorkspaceRegistry(checker, node.whenTrue, field, seen) ||
      fromWorkspaceRegistry(checker, node.whenFalse, field, seen)
    );
  if (
    ts.isObjectBindingPattern(node) &&
    ts.isVariableDeclaration(node.parent) &&
    node.parent.initializer
  )
    return fromWorkspaceRegistry(checker, node.parent.initializer, field, seen);
  if (ts.isIdentifier(node)) {
    const declaration = checker.getSymbolAtLocation(node)?.valueDeclaration;
    if (declaration && ts.isVariableDeclaration(declaration) && declaration.initializer)
      return fromWorkspaceRegistry(checker, declaration.initializer, field, seen);
    if (
      declaration &&
      ts.isBindingElement(declaration) &&
      (declaration.propertyName ?? declaration.name).getText() === field &&
      ts.isVariableDeclaration(declaration.parent.parent) &&
      declaration.parent.parent.initializer
    ) {
      return field === 'extensionManager'
        ? fromComfyApp(checker, declaration.parent.parent.initializer, new Set())
        : fromWorkspaceRegistry(
            checker,
            declaration.parent.parent.initializer,
            'extensionManager',
            seen,
          );
    }
  }
  if (ts.isCallExpression(node)) {
    const declaration = checker.getResolvedSignature(node)?.declaration;
    if (!declaration || !ts.isFunctionDeclaration(declaration)) return false;
    const owner =
      field === 'extensionManager' ? 'ComfyExtensionManager.ts' : 'ComfyWorkflowStore.ts';
    return (
      declaration
        .getSourceFile()
        .fileName.replaceAll('\\', '/')
        .endsWith('/core/' + owner) &&
      (field === 'extensionManager' ||
        ['rawComfyWorkflowStore', 'comfyWorkflowStoreOr'].includes(declaration.name?.text ?? ''))
    );
  }
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const name = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : ts.isStringLiteralLike(node.argumentExpression)
        ? node.argumentExpression.text
        : undefined;
    if (ts.isPropertyAccessExpression(node) && node.expression.kind === ts.SyntaxKind.ThisKeyword) {
      const symbol = checker.getSymbolAtLocation(node.name);
      const declaration = symbol?.valueDeclaration;
      if (
        declaration &&
        ts.isPropertyDeclaration(declaration) &&
        ts.isClassLike(declaration.parent)
      ) {
        if (
          declaration.initializer &&
          fromWorkspaceRegistry(checker, declaration.initializer, field, seen)
        )
          return true;
        const constructor = declaration.parent.members.find(ts.isConstructorDeclaration);
        const assignsRegistry = (child: ts.Node): boolean => {
          if (
            ts.isBinaryExpression(child) &&
            child.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
            ts.isPropertyAccessExpression(child.left) &&
            child.left.expression.kind === ts.SyntaxKind.ThisKeyword &&
            checker.getSymbolAtLocation(child.left.name) === symbol
          )
            return fromWorkspaceRegistry(checker, child.right, field, seen);
          return ts.forEachChild(child, (node) => assignsRegistry(node) || undefined) ?? false;
        };
        if (constructor?.body && assignsRegistry(constructor.body)) return true;
      }
    }
    if (name === field)
      return field === 'extensionManager'
        ? fromComfyApp(checker, node.expression, new Set())
        : fromWorkspaceRegistry(checker, node.expression, 'extensionManager', seen);
  }
  return false;
}

/** Retain native receiver identity when a derived host interface redeclares a member. */
export function receiverNames(type: ts.Type): Set<string> {
  const names = new Set<string>();
  const seen = new Set<ts.Type>();
  const pending = [type];
  while (pending.length) {
    const current = pending.pop();
    if (!current || seen.has(current)) continue;
    seen.add(current);
    const name = current.getSymbol()?.name;
    if (name) names.add(name);
    const bases = current.getBaseTypes();
    if (bases) pending.push(...bases);
  }
  return names;
}

/** Return the host interaction when its receiver or declared property identifies the boundary. */
export function nativeMemberKind(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  name: string,
): string | null {
  if (name === 'link' || name === 'links')
    return nativeSocketReceiver(checker, receiver, name) ? 'host socket link field' : null;
  if (name === 'beforeChange' || name === 'afterChange')
    return nativeGraphHistoryReceiver(checker, receiver) ? 'host graph history' : null;
  if (name === 'extensionManager' && fromComfyApp(checker, receiver, new Set()))
    return 'host extension registry';
  if (name === 'workflow' && fromWorkspaceRegistry(checker, receiver, 'extensionManager'))
    return 'host workflow registry';
  if (name === 'activeWorkflow' && fromWorkspaceRegistry(checker, receiver, 'workflow'))
    return 'host selected workflow';
  if (name === 'settings')
    return fromComfyField(checker, receiver, 'ui') ? 'host UI registry' : null;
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
      fromComfyField(checker, receiver.expression, 'ui')
    )
      return 'host settings operation';
  }
  if (
    !linkEndpointFields.has(name) &&
    !widgetPresentationFlags.has(name) &&
    !nodeGeometryFields.has(name) &&
    ![
      'setGraph',
      'openSubgraph',
      'onConfigure',
      'onSerialize',
      'dispatchCustomEvent',
      'setDirtyCanvas',
      'getLink',
      'getSlotPosition',
      'getConnectionPos',
      'graph',
      'subgraph',
      'id',
      'widgets',
      'name',
      'isSubgraphNode',
      'rootGraph',
      'last_value',
      'onWidgetChanged',
      'type',
      'class_type',
    ].includes(name)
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
    const declarations = receiverNames(type);
    for (const owner of owners) declarations.add(owner);
    if (linkEndpointFields.has(name)) {
      const rawEndpoint =
        (name === 'origin_id' ||
          name === 'target_id' ||
          name === 'origin_slot' ||
          name === 'target_slot') &&
        !property &&
        (type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown));
      if (rawEndpoint || [...declarations].some((owner) => nativeLinkTypes.has(owner)))
        return 'host link endpoint';
      continue;
    }
    if (name === 'onConfigure' || name === 'onSerialize') {
      const key = ts.isIdentifier(receiver)
        ? receiver.text
        : ts.isPropertyAccessExpression(receiver)
          ? receiver.name.text
          : '';
      if (
        [...declarations].some((owner) =>
          [
            'ComfyGraphPersistenceHooks',
            'LegacyCubeContainerMigrationGraph',
            'CubeNodeLifecycleGraph',
            'CubeRuntimeGraph',
            'ComfyGraph',
          ].includes(owner),
        ) ||
        (!property &&
          /^(?:#?graph|graphRef)$/.test(key) &&
          (type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)))
      )
        return 'host workflow persistence hook';
      continue;
    }
    if (name === 'setGraph' || name === 'openSubgraph') {
      if (
        declarations.has('ComfyNavigationCanvas') ||
        declarations.has('ComfySubgraphCanvas') ||
        declarations.has('ComfyCanvas') ||
        fromComfyField(checker, receiver, 'canvas')
      )
        return 'host canvas graph transition';
      continue;
    }
    if (name === 'setDirtyCanvas') {
      if (
        declarations.has('ComfyGraph') ||
        declarations.has('LegacyCubeMigrationGraph') ||
        (!property &&
          (type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)))
      )
        return 'host graph redraw';
      continue;
    }
    if (name === 'dispatchCustomEvent') {
      if (
        declarations.has('ComfyHostApi') ||
        (!property &&
          (type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)))
      )
        return 'host API event dispatcher';
      continue;
    }
    if (name === 'getSlotPosition' || name === 'getConnectionPos') {
      if (
        declarations.has('ComfyNode') ||
        (!property &&
          (type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)))
      )
        return 'host slot position';
      continue;
    }
    if (nodeGeometryFields.has(name)) {
      if ([...declarations].some((owner) => nativeGraphNodeTypes.has(owner)))
        return name === 'pos' || name === 'setPos' ? 'host node position' : 'host node size';
      continue;
    }
    if (widgetPresentationFlags.has(name)) {
      if (declarations.has('ComfyWidget')) return 'host widget flag';
      continue;
    }
    if (
      name === 'onWidgetChanged' &&
      (declarations.has('ComfyNode') ||
        (!property &&
          (type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown))))
    )
      return 'host widget change hook';
    if (
      name === 'isSubgraphNode' &&
      (!property ||
        [
          'ComfyNode',
          'NativeSubgraphMethod',
          'NativeSubgraphNode',
          'NativeConversionNode',
          'CubeNode',
          'TraversableSubgraphNode',
        ].some((owner) => declarations.has(owner)))
    )
      return 'host subgraph predicate';
    if (name === 'rootGraph' && declarations.has('ComfyNode')) return 'host node root graph';
    if (name === 'last_value' && declarations.has('ComfyWidget'))
      return 'host previous widget value';
    if (name === 'name') {
      if (declarations.has('ComfyWidget') || declarations.has('ComfyNamedWidget'))
        return 'host widget identity';
      continue;
    }
    if (name === 'type' || name === 'class_type') {
      if (declarations.has('ComfyNode') || declarations.has('ComfyNodeClassFields'))
        return 'host node class';
      continue;
    }
    if (name === 'widgets') {
      if (declarations.has('ComfyNode') || declarations.has('ComfyNodeWidgetOwner'))
        return 'host node widget list';
      continue;
    }
    if (name === 'id') {
      if ([...declarations].some((owner) => nativeNodeIdentities.has(owner)))
        return 'host node identity';
      continue;
    }
    if (name === 'getLink') {
      if (
        declarations.has('ComfyGraph') ||
        (!property &&
          (type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)))
      )
        return 'host graph hook';
    } else if (declarations.has('ComfyEditorCanvas')) {
      return 'host editor canvas';
    } else if (
      name === 'subgraph' &&
      [...declarations].some((owner) => nativeSubgraphNodes.has(owner))
    ) {
      return 'host node attachment';
    }
  }
  return null;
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
