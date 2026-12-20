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

import {
  comfyVueComponent,
  matchesComfyPrimeComponent,
  matchesComfyVueComponent,
} from '../core/ComfyVueComponents.js';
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
  loadRestyledCardSlotRemeasure,
} from './ComfySlotOffsetSync.js';
import {
  comfyNodeFieldRecords,
  comfyNodeStateLookup,
  registeredComfyNodeState,
} from './ComfyNodeStateStore.js';
import {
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
const SINGLE_SELECT_COMPONENT_PATTERN = new RegExp(
  /__name:[`'"]/.source + comfyVueComponent.singleSelect + /[`'"]/.source,
);
const TAGS_INPUT_COMPONENT_PATTERN = new RegExp(
  /__name:[`'"]/.source + comfyVueComponent.tagsInput + /[`'"]/.source,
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
  requestSlotLayoutSync(): void;
}

export type RuntimeModuleImporter = (url: string) => Promise<UnknownRecord>;
export type RuntimeTextFetcher = ComfyRuntimeTextFetcher;

/** Resolve native socket synchronization without loading a second node component or Vue renderer. */
export async function loadComfyNativeSlotLayoutSync(
  documentRef: Document,
  fetchText: RuntimeTextFetcher = comfyRuntimeDiscovery(documentRef).read,
  importModule: RuntimeModuleImporter = installedImporter(documentRef, fetchText),
): Promise<() => void> {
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
  let owner: ComfyFrontendModule | undefined;
  try {
    const discovery = await discoverModules(documentRef, fetchText, [
      { key: 'slotLayout', matches: exposesSlotLayoutCapability },
    ]);
    owner = discovery.modules.get('slotLayout');
  } catch (error: unknown) {
    if (!(error instanceof NativeRendererCompatibilityError)) throw error;
  }
  // No module of this host names the function: it measures each card's sockets itself.
  if (!owner) return await loadRestyledCardSlotRemeasure(documentRef, fetchText, importModule);
  if (!isGlobalSlotOwner(owner.source))
    throw new NativeRendererCompatibilityError('Unexpected Comfy slot scheduler.');
  const synchronize = resolveComfySlotLayoutFunction(await importModule(owner.url), owner.source);
  if (!synchronize)
    throw new NativeRendererCompatibilityError(
      'Comfy native socket synchronization is unavailable.',
    );
  return () => {
    synchronize();
  };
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
  const moduleUrl = URL.createObjectURL(new Blob([moduleSource], { type: 'text/javascript' }));
  try {
    const loaded = await importModule(moduleUrl);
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
  } finally {
    URL.revokeObjectURL(moduleUrl);
  }
}

/** Name the select family the installed Settings panel renders. */
export interface ComfySettingsSelectComponent {
  readonly form: 'primeVue' | 'singleSelect' | 'translatedSingleSelect';
  readonly component: UnknownRecord;
}

/** Load the select Comfy's Settings panel renders: its own SingleSelect, or PrimeVue's on older hosts. */
export async function loadComfySettingsSelectComponent(
  documentRef: Document,
  fetchText: RuntimeTextFetcher = comfyRuntimeDiscovery(documentRef).read,
  importModule: RuntimeModuleImporter = installedImporter(documentRef, fetchText),
): Promise<ComfySettingsSelectComponent> {
  const discovery = await discoverModules(documentRef, fetchText, [
    {
      key: 'select',
      matches: (module) =>
        exposesComfySingleSelect(module) || isComfyVendorModule(module.url, 'primeVue'),
    },
  ]);
  const module = requireModule(discovery.modules, 'select');
  const exported = Object.values(await importModule(module.url)).filter(isRecord);
  if (isComfyVendorModule(module.url, 'primeVue')) {
    const component = exported.find((value) =>
      matchesComfyPrimeComponent(value, comfyVueComponent.primeSelect),
    );
    if (component) return { form: 'primeVue', component };
    throw new NativeRendererCompatibilityError(
      `Comfy PrimeVue runtime no longer exports the ${comfyVueComponent.primeSelect} component.`,
    );
  }
  // Comfy 1.59 exports the translated wrapper; 1.57 and 1.58 export the select itself.
  const named = (name: string): UnknownRecord | undefined =>
    exported.find((value) => matchesComfyVueComponent(value, name));
  const translated = named(comfyVueComponent.appSingleSelect);
  if (translated) return { form: 'translatedSingleSelect', component: translated };
  const select = named(comfyVueComponent.singleSelect);
  if (select) return { form: 'singleSelect', component: select };
  throw new NativeRendererCompatibilityError(
    `Comfy no longer exports its ${comfyVueComponent.singleSelect} component.`,
  );
}

/** Name the editable multi-value control the installed Comfy ships. */
export type ComfySettingsTagEntryComponents =
  | { readonly form: 'primeVue'; readonly autoComplete: UnknownRecord }
  | {
      /** Comfy 1.59 exports one editor that renders each value and its removal itself. */
      readonly form: 'tagEditor';
      readonly editor: UnknownRecord;
      readonly input: UnknownRecord;
    }
  | {
      readonly form: 'tagsInput';
      readonly root: UnknownRecord;
      readonly input: UnknownRecord;
      readonly item: UnknownRecord;
      readonly itemDelete: UnknownRecord;
      readonly itemText: UnknownRecord;
    };

/** Load Comfy's editable multi-value control: its own tag input, or PrimeVue's AutoComplete on older hosts. */
export async function loadComfySettingsTagEntryComponents(
  documentRef: Document,
  fetchText: RuntimeTextFetcher = comfyRuntimeDiscovery(documentRef).read,
  importModule: RuntimeModuleImporter = installedImporter(documentRef, fetchText),
): Promise<ComfySettingsTagEntryComponents> {
  const discovery = await discoverModules(documentRef, fetchText, [
    {
      key: 'tagEntry',
      matches: (module) =>
        exposesComfyTagsInput(module) || isComfyVendorModule(module.url, 'primeVue'),
    },
  ]);
  const module = requireModule(discovery.modules, 'tagEntry');
  const exported = Object.values(await importModule(module.url)).filter(isRecord);
  if (isComfyVendorModule(module.url, 'primeVue')) {
    const autoComplete = exported.find((value) =>
      matchesComfyPrimeComponent(value, comfyVueComponent.primeAutoComplete),
    );
    if (autoComplete) return { form: 'primeVue', autoComplete };
    throw new NativeRendererCompatibilityError(
      `Comfy PrimeVue runtime no longer exports the ${comfyVueComponent.primeAutoComplete} component.`,
    );
  }
  const part = (name: string): UnknownRecord => {
    const component = exported.find((value) => matchesComfyVueComponent(value, name));
    if (component) return component;
    throw new NativeRendererCompatibilityError(`Comfy no longer exports its ${name} component.`);
  };
  const editor = exported.find((value) =>
    matchesComfyVueComponent(value, comfyVueComponent.tagEditor),
  );
  if (editor) return { form: 'tagEditor', editor, input: part(comfyVueComponent.tagsInputInput) };
  return {
    form: 'tagsInput',
    root: part(comfyVueComponent.tagsInput),
    input: part(comfyVueComponent.tagsInputInput),
    item: part(comfyVueComponent.tagsInputItem),
    itemDelete: part(comfyVueComponent.tagsInputItemDelete),
    itemText: part(comfyVueComponent.tagsInputItemText),
  };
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
  const requestSlotLayoutSyncForAllNodes =
    globalSync ??
    deferredRestyledCardSlotRemeasure(documentRef, fetchText, importModule, graphView.url);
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
    requestSlotLayoutSync: () => {
      requestSlotLayoutSyncForAllNodes();
    },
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
  const transformedUrl = URL.createObjectURL(new Blob([moduleSource], { type: 'text/javascript' }));
  try {
    const loaded = await importModule(transformedUrl);
    const value = loaded[NODE_DATA_FUNCTION_EXPORT];
    if (
      typeof value !== 'function' ||
      value.name !== comfyRuntimeFunctionName.nodeData ||
      value.length !== 1
    )
      return null;
    return (...args: unknown[]) => Reflect.apply(value, undefined, args) as unknown;
  } finally {
    URL.revokeObjectURL(transformedUrl);
  }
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

/** Recognize the chunk that defines the select Comfy's own Settings panel renders. */
function exposesComfySingleSelect(module: ComfyFrontendModule): boolean {
  return SINGLE_SELECT_COMPONENT_PATTERN.test(module.source);
}

/** Recognize the chunk that defines Comfy's own tag input and its parts. */
function exposesComfyTagsInput(module: ComfyFrontendModule): boolean {
  return TAGS_INPUT_COMPONENT_PATTERN.test(module.source);
}

/** Recognize GraphView by the native component definition SugarCubes reuses. */
function exposesNativeNodeComponent(module: ComfyFrontendModule): boolean {
  return NATIVE_NODE_COMPONENT_PATTERN.test(module.source);
}

/** Refuse to evaluate a source obtained by another reader, application, or document. */
function installedImporter(
  document: Document,
  fetchText: RuntimeTextFetcher,
): RuntimeModuleImporter {
  const assertCurrent = () => {
    if (comfyRuntimeDiscovery(document).read !== fetchText)
      throw new NativeRendererCompatibilityError('Comfy runtime discovery was superseded.');
  };
  return async (url) => {
    assertCurrent();
    const module = await importRuntimeModule(url);
    assertCurrent();
    return module;
  };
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
