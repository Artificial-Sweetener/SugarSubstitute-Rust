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
import { nativeCommandObjectKind } from './native-command-object.js';
import { forwardsNativeData, plainHostDataRead } from './documented-host-data.js';
import {
  fromComfyApp,
  fromComfyField,
  fromWorkspaceRegistry,
  graphFromCheckedApplication,
} from './native-app-receivers.js';
import {
  nativePortOrigin,
  nativeSocketCollectionKind,
  nativeSocketReceiver,
} from './socket-link-receiver.js';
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
  '_collapsed_width',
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

const nativeNodeIdentities = new Set(['ComfyNode', 'NativeGraphNode', 'NativeBoundaryNode']);
const nativeSubgraphNodes = new Set([
  'ComfyNode',
  'CubeNode',
  'NativeConversionNode',
  'NativeSubgraphNode',
  'TraversableSubgraphNode',
  'CubeExternalInterfaceNode',
]);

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

/** Resolve a private Vue property chain through checked record lookups and const aliases. */
function recordMemberOrigin(
  checker: ts.TypeChecker,
  value: ts.Node,
  key: string,
): ts.Node | undefined {
  const seen = new Set<ts.Node>();
  while (!seen.has(value)) {
    seen.add(value);
    if (
      ts.isAsExpression(value) ||
      ts.isNonNullExpression(value) ||
      ts.isParenthesizedExpression(value)
    ) {
      value = value.expression;
      continue;
    }
    if (
      ts.isConditionalExpression(value) &&
      ts.isObjectLiteralExpression(value.whenFalse) &&
      !value.whenFalse.properties.length
    ) {
      value = value.whenTrue;
      continue;
    }
    if (ts.isPropertyAccessExpression(value))
      return value.name.text === key ? value.expression : undefined;
    if (ts.isElementAccessExpression(value)) {
      const field = checker.getTypeAtLocation(value.argumentExpression);
      return field.isStringLiteral() && field.value === key ? value.expression : undefined;
    }
    if (!ts.isIdentifier(value)) return;
    const declaration = checker.getSymbolAtLocation(value)?.valueDeclaration;
    if (
      !declaration ||
      !ts.isVariableDeclaration(declaration) ||
      !declaration.initializer ||
      !ts.isVariableDeclarationList(declaration.parent) ||
      !(declaration.parent.flags & ts.NodeFlags.Const)
    )
      return;
    value = declaration.initializer;
  }
}

const mountedVueMembers: Readonly<Record<string, readonly [string, string]>> = {
  component: ['ComfyMountedVNode', 'host Vue mounted VNode'],
  props: ['MountedVuePropsSource', 'host Vue mounted props'],
  widget: ['ComfyMountedProps', 'host Vue field widget prop'],
  nodeData: ['ComfyMountedProps', 'host Vue card data'],
  proxy: ['ComfyMountedInstance', 'host Vue field observer'],
  $watch: ['ComfyMountedProxy', 'host Vue field observer'],
  emit: ['ComfyMountedInstance', 'host Vue field emitter'],
};

/** Type declarations distinguish native Vue records from SugarCubes component options and emitters. */
function mountedVueMember(checker: ts.TypeChecker, receiver: ts.Node, key: string): string | null {
  if (!Object.hasOwn(mountedVueMembers, key)) return null;
  const rule = mountedVueMembers[key];
  if (!rule) return null;
  const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
  const property = type.getProperty(key);
  if (property) {
    const declared = property.declarations?.some(
      (decl) =>
        ts.isInterfaceDeclaration(decl.parent) &&
        decl.parent.name.text === rule[0] &&
        decl
          .getSourceFile()
          .fileName.replaceAll('\\\\', '/')
          .endsWith('/frontend/comfyui/ui/surface/ComfyMountedComponent.ts'),
    );
    return declared ? rule[1] : null;
  }
  if (!type.getStringIndexType() && !(type.flags & ts.TypeFlags.Any)) return null;
  const instance = (value: ts.Node) => recordMemberOrigin(checker, value, 'component');
  if (key === 'props' || key === 'emit' || key === 'proxy')
    return instance(receiver) ? rule[1] : null;
  if (key === '$watch') {
    const component = recordMemberOrigin(checker, receiver, 'proxy');
    return component && instance(component) ? rule[1] : null;
  }
  if (key === 'widget' || key === 'nodeData') {
    const component = recordMemberOrigin(checker, receiver, 'props');
    return component && instance(component) ? rule[1] : null;
  }
  return null;
}

/** Return the host interaction when its receiver or declared property identifies the boundary. */
export function nativeMemberKind(
  checker: ts.TypeChecker,
  receiver: ts.Node,
  name: string,
  site?: ts.Node,
): string | null {
  if (name === 'queue_pending' || name === 'queue_running') return 'host queue response collection';
  if (name === 'showAdvanced' || name === 'isWidgetVisible' || name === 'isVisible') {
    const declared = checker
      .getNonNullableType(checker.getTypeAtLocation(receiver))
      .getProperty(name);
    const owner = name === 'isVisible' ? 'ComfyWidget' : 'ComfyNode';
    if (
      declared?.declarations?.some(
        (d) =>
          ts.isInterfaceDeclaration(d.parent) &&
          d.parent.name.text === owner &&
          d
            .getSourceFile()
            .fileName.replaceAll('\\\\', '/')
            .endsWith('/frontend/comfyui/ui/types/graph.ts'),
      )
    ) {
      if (name === 'showAdvanced') return 'host node advanced state';
      return name === 'isVisible'
        ? 'host widget visibility predicate'
        : 'host node visibility predicate';
    }
  }
  if (name === 'title') {
    const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
    if (receiverNames(type).has('ComfyGroup')) return 'host group title field';
  }
  if (name === 'canvasX' || name === 'canvasY') {
    const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
    const event = type
      .getProperty('preventDefault')
      ?.declarations?.some(
        (declaration) =>
          declaration.getSourceFile().hasNoDefaultLib &&
          ts.isInterfaceDeclaration(declaration.parent) &&
          declaration.parent.name.text === 'Event',
      );
    return event ? 'host canvas event coordinate' : null;
  }
  const commandMember = nativeCommandObjectKind(checker, receiver, name);
  if (commandMember) return commandMember;
  if (name === 'ds' || name === 'activeState' || name === 'initialState') {
    const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
    const property = type.getProperty(name);
    if (
      property?.declarations?.some(
        (decl) =>
          ts.isInterfaceDeclaration(decl.parent) && decl.parent.name.text === 'TrackedDocument',
      ) ||
      (!property &&
        (type.getStringIndexType() || type.flags & ts.TypeFlags.Any) &&
        /(?:^|\.#?)tracker$/.test(receiver.getText()))
    )
      return 'host tracked document';
  }
  if (name === 'changeTracker') {
    const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
    const property = type.getProperty(name);
    const declared = property?.declarations?.some(
      (declaration) =>
        ts.isInterfaceDeclaration(declaration.parent) &&
        declaration.parent.name.text === 'ComfyTrackedWorkflow',
    );
    const dynamic =
      type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.TypeParameter);
    if (
      declared ||
      (dynamic &&
        !property &&
        /(?:^|\.#?)(?:workflow|target|open|other|active|owner)$/.test(receiver.getText()))
    )
      return 'host workflow tracker';
  }
  if (name === 'name' || name === 'type' || name === 'label') {
    const port = nativePortOrigin(checker, receiver);
    if (port === 'subgraph' && name !== 'label') return 'host subgraph port field';
    if (port === 'node')
      return name === 'type' ? 'host socket data type' : 'host socket display label';
  }
  const mounted = mountedVueMember(checker, receiver, name);
  if (mounted) return mounted;
  if (name === 'widget' && nativeSocketReceiver(checker, receiver, name))
    return 'host socket widget binding';
  if (name === 'link' || name === 'links')
    return nativeSocketReceiver(checker, receiver, name) ? 'host socket link field' : null;
  if (name === 'beforeChange' || name === 'afterChange')
    return nativeGraphHistoryReceiver(checker, receiver) ? 'host graph history' : null;
  if (name === 'nodeId' || name === 'captureWheel') {
    const symbol = checker.getNonNullableType(checker.getTypeAtLocation(receiver)).getSymbol();
    if (
      symbol?.name === 'DOMStringMap' &&
      symbol.declarations?.some((decl) => decl.getSourceFile().hasNoDefaultLib)
    )
      return name === 'nodeId' ? 'host card dataset' : 'host wheel capture dataset';
  }
  if (name === 'graph' && graphFromCheckedApplication(checker, receiver))
    return 'host checked application graph';
  if (name === 'canvas' || name === 'graph') {
    const access = receiver.parent;
    const operation = access.parent;
    if (
      operation &&
      (ts.isPropertyAccessExpression(access) || ts.isElementAccessExpression(access))
    ) {
      const graphDefault =
        name === 'graph' &&
        ts.isBinaryExpression(operation) &&
        operation.left === access &&
        operation.right.kind === ts.SyntaxKind.NullKeyword &&
        [ts.SyntaxKind.BarBarToken, ts.SyntaxKind.QuestionQuestionToken].includes(
          operation.operatorToken.kind,
        );
      const canvasProbe =
        name === 'canvas' &&
        ts.isCallExpression(operation) &&
        operation.arguments[0] === access &&
        ts.isIdentifier(operation.expression) &&
        operation.expression.text === 'isRecord';
      if (graphDefault || canvasProbe) {
        const app = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
        const graph = checker.getNonNullableType(checker.getTypeAtLocation(access));
        const adapterApp =
          ts.isCallExpression(receiver) &&
          ts.isPropertyAccessExpression(receiver.expression) &&
          receiver.expression.name.text === 'getApp' &&
          graph.getSymbol()?.name === 'ComfyGraph';
        if (
          adapterApp ||
          (fromComfyApp(checker, receiver, new Set()) &&
            (app.getStringIndexType() ||
              app.flags & ts.TypeFlags.Any ||
              ['ComfyApplication', 'ApplicationGraphHost'].includes(app.getSymbol()?.name ?? '')))
        )
          return graphDefault
            ? 'host application graph fallback'
            : 'host application canvas record';
      }
    }
  }
  if (name === 'rootGraph' && fromComfyApp(checker, receiver, new Set())) {
    const appType = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
    if (
      appType.getStringIndexType() ||
      appType.getSymbol()?.name === 'ComfyApplication' ||
      appType.flags & ts.TypeFlags.Any
    )
      return 'host application root graph';
  }
  if (name === 'extensionManager' && fromComfyApp(checker, receiver, new Set()))
    return 'host extension registry';
  if (name === 'sidebarTab' && fromWorkspaceRegistry(checker, receiver, 'extensionManager'))
    return 'host sidebar registry';
  if (
    ['activeSidebarTabId', 'toggleSidebarTab', 'sidebarTabs'].includes(name) &&
    fromWorkspaceRegistry(checker, receiver, 'sidebarTab')
  )
    return 'host sidebar state';
  if (name === 'workflow' && fromWorkspaceRegistry(checker, receiver, 'extensionManager'))
    return 'host workflow registry';
  if (name === '$subscribe') {
    const type = checker.getNonNullableType(checker.getTypeAtLocation(receiver));
    if (
      type.getSymbol()?.name === 'ComfyObservableStore' ||
      fromWorkspaceRegistry(checker, receiver, 'workflow') ||
      fromWorkspaceRegistry(checker, receiver, 'extensionManager') ||
      (!type.getProperty(name) &&
        (type.getStringIndexType() || type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)))
    )
      return 'host store subscription';
  }
  if (name === 'command' && fromWorkspaceRegistry(checker, receiver, 'extensionManager'))
    return 'host command service';
  if (name === 'execute' && fromWorkspaceRegistry(checker, receiver, 'command'))
    return 'host command executor';
  if (name === 'reorderWorkflows' && fromWorkspaceRegistry(checker, receiver, 'workflow'))
    return 'host workflow reorder';
  if (name === 'openWorkflows' && fromWorkspaceRegistry(checker, receiver, 'workflow'))
    return 'host open workflows';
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
      'onDragOver',
      'onDragDrop',
      'onConnectionsChange',
      'onConfigure',
      'onSerialize',
      'dispatchCustomEvent',
      'setDirtyCanvas',
      'convertCanvasToOffset',
      'setDirty',
      'ds',
      'getLink',
      'getSlotPosition',
      'getConnectionPos',
      'graph',
      'subgraph',
      'id',
      'properties',
      'flags',
      'mode',
      'widgets',
      'inputs',
      'outputs',
      'name',
      'label',
      'isSubgraphNode',
      'rootGraph',
      'last_value',
      'options',
      'value',
      'callback',
      'onWidgetChanged',
      'type',
      'class_type',
      'extra',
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
    const access =
      site && ts.isElementAccessExpression(site.parent) && site.parent.argumentExpression === site
        ? site.parent
        : site;
    const props = name === 'options' ? recordMemberOrigin(checker, receiver, 'widget') : undefined;
    if (
      name === 'options' &&
      (declarations.has('ComfyWidget') ||
        declarations.has('NativeWidgetOptions') ||
        declarations.has('ComfyProjectedWidget') ||
        (props && mountedVueMember(checker, props, 'widget')))
    ) {
      if (access && declarations.has('ComfyWidget') && plainHostDataRead(checker, access, type))
        return null;
      return 'host widget option record';
    }
    if (
      name === 'value' &&
      (declarations.has('ComfyWidget') ||
        declarations.has('NativeWidgetCurrentValue') ||
        declarations.has('ComfyProjectedWidget'))
    ) {
      if (access && ts.isTypeOfExpression(access.parent)) {
        const comparison = access.parent.parent;
        if (
          ts.isBinaryExpression(comparison) &&
          ((ts.isStringLiteralLike(comparison.right) && comparison.right.text === 'string') ||
            (ts.isStringLiteralLike(comparison.left) && comparison.left.text === 'string'))
        )
          return 'host widget current text';
      }
    }
    if (declarations.has('ComfyNode')) {
      if (name === 'onDragOver' || name === 'onDragDrop') return 'host node drop callback';
      if (name === 'onConnectionsChange') {
        const access = receiver.parent;
        if (!(ts.isCallExpression(access.parent) && access.parent.expression === access))
          return 'host node connection observer';
      }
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
    if (
      name === 'convertCanvasToOffset' &&
      (declarations.has('ComfyCanvas') || fromComfyField(checker, receiver, 'canvas'))
    )
      return 'host canvas transform';
    if (name === 'setDirty' || name === 'ds') {
      if (
        declarations.has('ComfyCanvas') ||
        (name === 'ds' && declarations.has('ComfyTransformHost')) ||
        fromComfyField(checker, receiver, 'canvas') ||
        (!property &&
          (type.getStringIndexType() || type.flags & ts.TypeFlags.Any) &&
          /(?:^|\.#?)(?:canvas|canvasRef)$/.test(receiver.getText()))
      )
        return name === 'ds' ? 'host canvas transform' : 'host canvas redraw';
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
      if ([...declarations].some((owner) => nativeGraphNodeTypes.has(owner))) {
        if (name === '_collapsed_width') return 'host collapsed layout width';
        return name === 'pos' || name === 'setPos' ? 'host node position' : 'host node size';
      }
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
    if (
      name === 'graph' &&
      ([...declarations].some((owner) => nativeGraphNodeTypes.has(owner)) ||
        (!property && type.getStringIndexType() && /(?:^|\.)node$/.test(receiver.getText())))
    )
      return 'host node owning graph';
    if (name === 'rootGraph' && declarations.has('ComfyNode')) return 'host node root graph';
    if (name === 'callback' && declarations.has('ComfyWidget')) return 'host widget callback';
    if (name === 'last_value' && declarations.has('ComfyWidget'))
      return 'host previous widget value';
    if (
      (name === 'type' || name === 'name') &&
      (declarations.has('NativeSubgraphPortFields') ||
        declarations.has('NativeSubgraphPortDefinition'))
    )
      return 'host subgraph port field';
    if (
      (name === 'label' || name === 'name') &&
      (declarations.has('ComfyInput') || declarations.has('ComfyOutput'))
    )
      return 'host socket display label';
    if (name === 'name') {
      if (declarations.has('ComfyWidget') || declarations.has('ComfyNamedWidget'))
        return 'host widget identity';
      continue;
    }
    if (name === 'type' && (declarations.has('ComfyInput') || declarations.has('ComfyOutput')))
      return 'host socket data type';
    if (name === 'type' || name === 'class_type') {
      if (declarations.has('ComfyNode') || declarations.has('ComfyNodeClassFields'))
        return 'host node class';
      continue;
    }
    if (name === 'mode' && [...declarations].some((owner) => nativeGraphNodeTypes.has(owner)))
      return 'host node execution mode';
    if (name === 'flags' && [...declarations].some((owner) => nativeGraphNodeTypes.has(owner)))
      return 'host node flags';
    if (
      name === 'extra' &&
      [...declarations].some((owner) =>
        [
          'ComfyGraph',
          'ComfyGraphExtraOwner',
          'NativeCubeSubgraph',
          'NativeCubeLayoutOwner',
          'NativeBoundaryGraph',
        ].includes(owner),
      )
    )
      return 'host graph extra field';
    if (name === 'properties') {
      if (declarations.has('ComfyGroup')) return 'host group property record';
      if (
        [...declarations].some((owner) => nativeGraphNodeTypes.has(owner)) &&
        !forwardsNativeData(checker, type, site)
      )
        return 'host node property record';
      continue;
    }
    if (name === 'inputs' || name === 'outputs') {
      if (name === 'inputs' && forwardsNativeData(checker, type, site)) continue;
      const collection = nativeSocketCollectionKind(checker, receiver, declarations);
      if (collection) return collection;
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
