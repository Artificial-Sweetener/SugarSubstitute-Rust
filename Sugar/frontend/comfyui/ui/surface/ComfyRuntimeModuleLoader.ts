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
/** Resolve the installed Comfy runtime modules used by native Nodes 2.0. */

import { comfyVueComponent, matchesComfyVueComponent } from '../core/ComfyVueComponents.js';
import {
  ComfyRuntimeAssetUnavailableError,
  isComfyModuleTransportFailure,
} from './ComfyRuntimeAssetRequest.js';
import { comfyRuntimeDiscovery } from './ComfyRuntimeDiscovery.js';
import type { ComfyNode } from '../types/graph.js';
import type { UnknownRecord } from '../types/common.js';
import { isRecord } from '../types/common.js';
import {
  comfyRuntimeFunctionName,
  exportsComfyNodeData,
  comfyVueFactoryExport,
  isNodeDataOwner,
  isGlobalSlotOwner,
  resolveComfyVueRenderRuntime,
  resolveComfyNodeDataFunction,
  resolveComfySlotLayoutFunction,
  type ComfyVueRenderRuntime,
} from './ComfyRuntimeFunctions.js';
import { extractNativeVueNodeData } from './NativeVueNodeData.js';
import {
  deferredRestyledCardSlotRemeasure,
  type CardRemeasure,
  loadRestyledCardSlotRemeasure,
} from './ComfySlotOffsetSync.js';
import {
  comfyNodeFieldRecords,
  comfyNodeStateLookup,
  registeredComfyNodeState,
} from './ComfyNodeStateStore.js';
import {
  discoverComfyFrontendModules,
  discoverModules,
  requireModule,
  NativeRendererCompatibilityError,
  hasInstalledImport,
  resolveComfyModuleReferences,
  isComfyVendorModule,
  type ComfyFrontendModule,
  type ComfyRuntimeTextFetcher,
} from './ComfyFrontendModuleGraph.js';

const NATIVE_NODE_COMPONENT_PATTERN = new RegExp(
  /(?<![\w$])([A-Za-z_$][\w$]{0,95})=([A-Za-z_$][\w$]{0,95})\(\{__name:[`'"]/.source +
    comfyVueComponent.graphNode +
    /[`'"]/.source,
);
const NATIVE_NODE_COMPONENT_EXPORT = 'sugarcubesNativeNodeComponent';
const NODE_DATA_FUNCTION_EXPORT = 'sugarcubesExtractVueNodeData';

export interface ComfyNodes2RuntimeAssets {
  entry: string;
  vueRuntime: string;
  /** Null on a Comfy whose renderer reads node state from its node data store. */
  nodeDataRuntime: string | null;
  slotLayoutRuntime: string | null;
  graphView: string;
}

export interface ComfySettingsRuntimeAssets {
  entry: string;
  vueRuntime: string;
  primeVueRuntime: string;
}

export interface ComfyVueNodeRenderRuntime extends ComfyVueRenderRuntime {
  extractVueNodeData(node: ComfyNode): UnknownRecord;
  requestSlotLayoutSync?(): void;
}

export interface ComfyVueRuntime extends ComfyVueNodeRenderRuntime {
  requestSlotLayoutSync: CardRemeasure;
}

export type RuntimeModuleImporter = (url: string) => Promise<UnknownRecord>;
export type RuntimeTextFetcher = ComfyRuntimeTextFetcher;

/** Resolve native socket synchronization without loading a second node component or Vue renderer. */
export async function loadComfyNativeSlotLayoutSync(
  documentRef: Document,
  fetchText: RuntimeTextFetcher = comfyRuntimeDiscovery(documentRef).read,
  importModule: RuntimeModuleImporter = installedImporter(documentRef, fetchText),
): Promise<CardRemeasure> {
  // A host that registers one state per node measures each card's sockets itself and has no
  // function for all of them; searching its modules for one would read every module it ships.
  if (comfyNodeStateLookup(documentRef)) {
    const discovery = await discoverModules(documentRef, fetchText, [
      { key: 'graphView', matches: exposesNativeNodeComponent },
    ]);
    const component = requireModule(discovery.modules, 'graphView');
    return await loadRestyledCardSlotRemeasure(
      documentRef,
      (url) => (url === component.url ? Promise.resolve(component.source) : fetchText(url)),
      importModule,
      component.url,
    );
  }
  const { modules } = await discoverComfyFrontendModules(
    documentRef,
    [
      { key: 'slotLayout', matches: exposesSlotLayoutCapability },
      { key: 'graphView', required: false, matches: exposesNativeNodeComponent },
    ],
    fetchText,
  );
  const owner = modules.get('slotLayout');
  if (!owner) {
    const card = requireModule(modules, 'graphView');
    return loadRestyledCardSlotRemeasure(documentRef, fetchText, importModule, card.url);
  }
  if (!isGlobalSlotOwner(owner.source))
    throw new NativeRendererCompatibilityError('Unexpected Comfy slot scheduler.');
  const synchronize = resolveComfySlotLayoutFunction(await importModule(owner.url), owner.source);
  if (!synchronize)
    throw new NativeRendererCompatibilityError(
      'Comfy native socket synchronization is unavailable.',
    );
  return () => synchronize();
}

/** Discover Nodes 2 assets by their semantic capabilities across Comfy's module graph. */
export async function discoverComfyNodes2RuntimeAssets(
  documentRef: Document,
  fetchText: RuntimeTextFetcher = comfyRuntimeDiscovery(documentRef).read,
  nodeDataFunction = true,
): Promise<ComfyNodes2RuntimeAssets> {
  const discovery = await discoverNodeModules(documentRef, fetchText, nodeDataFunction);
  return {
    entry: discovery.entry,
    vueRuntime: requireModule(discovery.modules, 'vue').url,
    nodeDataRuntime: nodeDataFunction ? requireModule(discovery.modules, 'nodeData').url : null,
    slotLayoutRuntime: discovery.modules.get('slotLayout')?.url ?? null,
    graphView: requireModule(discovery.modules, 'graphView').url,
  };
}

/** Resolve sources and their provenance together for both diagnostics and live acquisition. */
function discoverNodeModules(
  documentRef: Document,
  fetchText: RuntimeTextFetcher,
  nodeDataFunction: boolean,
) {
  return discoverModules(documentRef, fetchText, [
    { key: 'vue', matches: (module) => isComfyVendorModule(module.url, 'vue') },
    { key: 'nodeData', required: nodeDataFunction, matches: exposesNodeDataCapability },
    { key: 'slotLayout', required: false, matches: exposesSlotLayoutCapability },
    { key: 'graphView', matches: exposesNativeNodeComponent },
  ]);
}

/** Discover Settings renderer assets independently of Nodes 2 internals. */
export async function discoverComfySettingsRuntimeAssets(
  documentRef: Document,
  fetchText: RuntimeTextFetcher = comfyRuntimeDiscovery(documentRef).read,
): Promise<ComfySettingsRuntimeAssets> {
  const discovery = await discoverModules(documentRef, fetchText, [
    { key: 'vue', matches: (module) => isComfyVendorModule(module.url, 'vue') },
    { key: 'primeVue', matches: (module) => isComfyVendorModule(module.url, 'primeVue') },
  ]);
  return {
    entry: discovery.entry,
    vueRuntime: requireModule(discovery.modules, 'vue').url,
    primeVueRuntime: requireModule(discovery.modules, 'primeVue').url,
  };
}

/** Match the live card to the installed vendor's component factory. */
function usesInstalledComponentFactory(
  graphView: ComfyFrontendModule,
  vue: ComfyFrontendModule,
): boolean {
  const exported = comfyVueFactoryExport(vue.source);
  const local = NATIVE_NODE_COMPONENT_PATTERN.exec(graphView.source)?.[2];
  return !!exported && !!local && hasInstalledImport(graphView, vue, exported, local);
}

/** Load Comfy's exact LGraphNode component without requiring a root-graph node. */
export async function loadComfyNativeNodeComponent(
  documentRef: Document,
  fetchText: RuntimeTextFetcher = comfyRuntimeDiscovery(documentRef).read,
  importModule: RuntimeModuleImporter = installedImporter(documentRef, fetchText),
): Promise<UnknownRecord> {
  const discovery = await discoverModules(documentRef, fetchText, [
    { key: 'graphView', matches: exposesNativeNodeComponent },
    { key: 'vue', matches: (module) => isComfyVendorModule(module.url, 'vue') },
  ]);
  const graphView = requireModule(discovery.modules, 'graphView');
  const vue = requireModule(discovery.modules, 'vue');
  if (!usesInstalledComponentFactory(graphView, vue))
    throw new NativeRendererCompatibilityError(
      'Comfy graph component is not linked to the installed Vue factory.',
    );
  const moduleSource = buildNativeNodeComponentModule(graphView.source, graphView.url);
  const loaded = await importProjection(moduleSource, importModule);
  const component = loaded[NATIVE_NODE_COMPONENT_EXPORT];
  if (
    !isRecord(component) ||
    !matchesComfyVueComponent(component, comfyVueComponent.graphNode) ||
    typeof component.setup !== 'function' ||
    !isRecord(component.props) ||
    !Object.hasOwn(component.props, 'nodeData')
  ) {
    throw new NativeRendererCompatibilityError(
      'Comfy native node component export was not an object.',
    );
  }
  return component;
}

/**
 * Expose the installed component while keeping every renderer dependency native.
 *
 * Comfy currently keeps LGraphNode private inside its GraphView chunk. SugarCubes
 * exports that component from a projection-only module, resolves its dependencies,
 * and leaves canonical layout-reference disposal with the graph's native mount.
 */
export function buildNativeNodeComponentModule(source: string, graphViewUrl: string): string {
  const declarations = [...source.matchAll(new RegExp(NATIVE_NODE_COMPONENT_PATTERN, 'g'))];
  const componentMatch = declarations.length === 1 ? declarations[0] : null;
  const componentIdentifier = componentMatch?.[1];
  if (
    !componentIdentifier ||
    !componentMatch ||
    !source.startsWith(',props:{nodeData:', componentMatch.index + componentMatch[0].length)
  ) {
    throw new NativeRendererCompatibilityError(
      'Comfy GraphView no longer contains the native LGraphNode component boundary.',
    );
  }
  const resolvedSource = resolveComfyModuleReferences(
    retainCanonicalLayoutReference(source),
    graphViewUrl,
  );
  return `${resolvedSource}\nexport{${componentIdentifier} as ${NATIVE_NODE_COMPONENT_EXPORT}};\n`;
}

/** Keep projected teardown from invalidating the graph's shared reactive geometry cache. */
function retainCanonicalLayoutReference(source: string): string {
  const declaration = source.match(
    /function\s+useNodeLayout\([^)]*\)\s*\{[\s\S]*?(?=\bfunction\s|$)/,
  )?.[0];
  if (!declaration?.includes('.cleanupNodeRef(')) return source;
  const cleanup =
    /(?<![\w$])([A-Za-z_$][\w$]{0,95})\(\(\)\s*=>\s*\{\s*([A-Za-z_$][\w$]{0,95})\.cleanupNodeRef\(([A-Za-z_$][\w$]{0,95})\)\s*;?\s*\}\)\s*;/g;
  const matches = [...declaration.matchAll(cleanup)];
  const match = matches[0];
  if (
    matches.length !== 1 ||
    !match ||
    !declaration.includes(`${match[2]}.getNodeLayoutRef(${match[3]})`)
  ) {
    throw new NativeRendererCompatibilityError(
      'Comfy native layout teardown changed; refusing to invalidate live graph geometry.',
    );
  }
  // Only the cloned projection module changes; Comfy's graph mount retains its cleanup hook.
  return source.replace(declaration, declaration.replace(match[0], ''));
}

/** Expose Comfy's retained private node-data function from its installed chunk. */
export function buildPrivateNodeDataModule(source: string, moduleUrl: string): string {
  const declarationPattern = new RegExp(`function\\s+${comfyRuntimeFunctionName.nodeData}\\s*\\(`);
  if (!declarationPattern.test(source)) {
    throw new NativeRendererCompatibilityError(
      'Comfy no longer retains the native node-data function boundary.',
    );
  }
  const resolvedSource = resolveComfyModuleReferences(source, moduleUrl);
  return `${resolvedSource}\nexport{${comfyRuntimeFunctionName.nodeData} as ${NODE_DATA_FUNCTION_EXPORT}};\n`;
}

/** Load only Vue's render primitives for non-node Comfy component mounts. */
export async function loadComfyVueRenderRuntime(
  documentRef: Document,
  fetchText: RuntimeTextFetcher = comfyRuntimeDiscovery(documentRef).read,
  importModule: RuntimeModuleImporter = installedImporter(documentRef, fetchText),
): Promise<ComfyVueRenderRuntime> {
  const vue = await discoverComfyVueRuntimeAsset(documentRef, fetchText);
  const rendering = comfyVueFactoryExport(vue.source)
    ? resolveComfyVueRenderRuntime(await importModule(vue.url), vue.source)
    : null;
  if (!rendering) {
    throw new NativeRendererCompatibilityError(
      'Comfy Vue render capabilities changed; refusing a non-native fallback.',
    );
  }
  return rendering;
}

/** Load and capability-check the actual renderer functions from installed Comfy. */
export async function loadComfyVueRuntime(
  documentRef: Document,
  fetchText: RuntimeTextFetcher = comfyRuntimeDiscovery(documentRef).read,
  importModule: RuntimeModuleImporter = installedImporter(documentRef, fetchText),
): Promise<ComfyVueRuntime> {
  // Comfy 1.57 replaced its node-data function with one registered state per node.
  const stateLookup = comfyNodeStateLookup(documentRef);
  const { modules } = await discoverNodeModules(documentRef, fetchText, !stateLookup);
  const vue = requireModule(modules, 'vue');
  const graphView = requireModule(modules, 'graphView');
  if (!usesInstalledComponentFactory(graphView, vue))
    throw new NativeRendererCompatibilityError(
      'Comfy graph component is not linked to the installed Vue factory.',
    );
  const data = stateLookup ? null : requireModule(modules, 'nodeData');
  const layout = modules.get('slotLayout');
  if ((data && !isNodeDataOwner(data.source)) || (layout && !isGlobalSlotOwner(layout.source)))
    throw new NativeRendererCompatibilityError('Unexpected Comfy node bindings.');
  const dataModule = data ? importModule(data.url) : Promise.resolve(null);
  const [vueModule, nodeDataModule, layoutModule] = await Promise.all([
    importModule(vue.url),
    dataModule,
    layout ? (layout.url === data?.url ? dataModule : importModule(layout.url)) : null,
  ]);
  const rendering = resolveComfyVueRenderRuntime(vueModule, vue.source);
  const extractVueNodeData = stateLookup
    ? (node: ComfyNode): unknown => {
        const state = registeredComfyNodeState(stateLookup, node);
        return state ? { ...state, widgets: comfyNodeFieldRecords(node) } : null;
      }
    : data && nodeDataModule
      ? await loadNodeDataFunction(data, nodeDataModule, importModule)
      : null;
  const globalSync =
    layout && layoutModule ? resolveComfySlotLayoutFunction(layoutModule, layout.source) : null;
  if (!rendering || !extractVueNodeData || (layout && !globalSync)) {
    throw new NativeRendererCompatibilityError(
      'Comfy native renderer capabilities changed; refusing a non-native fallback.',
    );
  }

  return {
    ...rendering,
    extractVueNodeData: (node) => {
      const value = extractNativeVueNodeData(node, extractVueNodeData);
      if (!isRecord(value)) {
        throw new NativeRendererCompatibilityError(
          'Comfy returned invalid native node render data.',
        );
      }
      return value;
    },
    requestSlotLayoutSync: globalSync
      ? () => globalSync()
      : deferredRestyledCardSlotRemeasure(documentRef, fetchText, importModule, graphView.url),
  };
}

/** Load a retained private node-data function when the chunk does not export it. */
async function loadNodeDataFunction(
  owner: ComfyFrontendModule,
  module: UnknownRecord,
  importModule: RuntimeModuleImporter,
): Promise<((...args: unknown[]) => unknown) | null> {
  if (exportsComfyNodeData(owner.source)) return resolveComfyNodeDataFunction(module, owner.source);
  if (
    Object.values(module).some(
      (value) => typeof value === 'function' && value.name === comfyRuntimeFunctionName.nodeData,
    )
  )
    return null;
  const moduleSource = buildPrivateNodeDataModule(owner.source, owner.url);
  const loaded = await importProjection(moduleSource, importModule);
  const value = loaded[NODE_DATA_FUNCTION_EXPORT];
  if (
    typeof value !== 'function' ||
    value.name !== comfyRuntimeFunctionName.nodeData ||
    value.length !== 1
  )
    return null;
  return (...args: unknown[]) => Reflect.apply(value, undefined, args) as unknown;
}

/** Discover Vue alone so unrelated private capabilities cannot block component rendering. */
async function discoverComfyVueRuntimeAsset(
  documentRef: Document,
  fetchText: RuntimeTextFetcher,
): Promise<ComfyFrontendModule> {
  const discovery = await discoverModules(documentRef, fetchText, [
    { key: 'vue', matches: (module) => isComfyVendorModule(module.url, 'vue') },
  ]);
  return requireModule(discovery.modules, 'vue');
}

/** Recognize the installed owner of Comfy's native node-data conversion. */
function exposesNodeDataCapability(module: ComfyFrontendModule): boolean {
  return module.source.includes(comfyRuntimeFunctionName.nodeData);
}

/** Recognize Comfy's optional global slot-layout coordinator. */
function exposesSlotLayoutCapability(module: ComfyFrontendModule): boolean {
  return module.source.includes(comfyRuntimeFunctionName.slotLayout);
}

/** Recognize GraphView by the native component definition SugarCubes reuses. */
function exposesNativeNodeComponent(module: ComfyFrontendModule): boolean {
  return NATIVE_NODE_COMPONENT_PATTERN.test(module.source);
}

const projections = new Map<string, RuntimeModuleImporter>();

/** Only the operation which produced this validated projection can evaluate its temporary URL. */
async function importProjection(
  source: string,
  load: RuntimeModuleImporter,
): Promise<UnknownRecord> {
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  projections.set(url, load);
  try {
    return await load(url);
  } finally {
    projections.delete(url);
    URL.revokeObjectURL(url);
  }
}

interface WidgetRegistry {
  readonly url: string;
  readonly entries: ReadonlyMap<string, string>;
}

/** Bind lazy widgets to the four declared direct children of the completed registry. */
function registeredWidget(url: string, registry: WidgetRegistry): boolean {
  const file = url.slice(url.lastIndexOf('/') + 1);
  return (
    /^[\w-]{1,160}\.js$/.test(file) &&
    new URL(file, registry.url).href === url &&
    [
      comfyVueComponent.widgetNumber,
      comfyVueComponent.widgetSelect,
      comfyVueComponent.widgetText,
      comfyVueComponent.widgetToggleSwitch,
    ].some((name) => file.startsWith(name + '-') && registry.entries.get(name) === url)
  );
}

/** Refuse to evaluate a source obtained by another reader, application, or document. */
export function installedImporter(
  document: Document,
  fetchText: RuntimeTextFetcher,
  widgets?: WidgetRegistry,
): RuntimeModuleImporter {
  const load: RuntimeModuleImporter = async (url) => {
    const session = comfyRuntimeDiscovery(document);
    if (session.read !== fetchText)
      throw new NativeRendererCompatibilityError('Comfy runtime discovery was superseded.');
    if (
      !session.received(url) &&
      projections.get(url) !== load &&
      !(widgets && session.received(widgets.url) && registeredWidget(url, widgets))
    )
      throw new NativeRendererCompatibilityError('Unverified Comfy module address.');
    const module = await importRuntimeModule(url);
    if (comfyRuntimeDiscovery(document) !== session)
      throw new NativeRendererCompatibilityError('Comfy runtime discovery was superseded.');
    return module;
  };
  return load;
}

/** Import a same-origin installed Comfy module by its discovered URL. */
async function importRuntimeModule(url: string): Promise<UnknownRecord> {
  let loaded: unknown;
  try {
    loaded = await import(url);
  } catch (error: unknown) {
    if (isComfyModuleTransportFailure(error))
      throw new ComfyRuntimeAssetUnavailableError(url, error);
    throw error;
  }
  if (!isRecord(loaded)) {
    throw new NativeRendererCompatibilityError('Comfy runtime module was not an object.');
  }
  return loaded;
}
