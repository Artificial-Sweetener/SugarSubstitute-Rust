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
/** Verify runtime function bindings from Comfy's installed, minified frontend modules. */
import type { UnknownRecord } from '../types/common.js';

type InstalledComfyFunction = (...args: unknown[]) => unknown;

/** Function names retained by the installed Vue vendor and Comfy node modules. */
export const comfyRuntimeFunctionName = {
  componentFactory: 'defineComponent',
  render: 'render',
  createVNode: 'h',
  nodeData: 'extractVueNodeData',
  slotLayout: 'requestSlotLayoutSyncForAllNodes',
  nodeMenu: 'showNodeOptions',
} as const;

export interface ComfyVueRenderRuntime {
  render(vnode: unknown, target: HTMLElement): void;
  /** Children are a list of nodes for an element, or named slot functions for a component. */
  h(component: unknown, props: UnknownRecord, children?: unknown): unknown;
}

/** Read the installed bundler's final named export table without running any module code. */
export function installedExports(source: string): ReadonlyMap<string, string> | null {
  const table = /\bexport\s*\{([^{}]+)\}\s*;?\s*(?:\/\/# sourceMappingURL=[^\n]*\s*)?$/.exec(
    source,
  );
  if (!table?.[1]) return null;
  const bindings = new Map<string, string>();
  const aliases = new Set<string>();
  for (const item of table[1].split(',')) {
    const match = /^([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(item.trim());
    const name = match?.[1];
    if (!name) return null;
    const alias = match?.[2] ?? name;
    if (aliases.has(alias) || bindings.has(name)) return null;
    aliases.add(alias);
    bindings.set(name, alias);
  }
  return bindings;
}

/** Check the retained name, live alias, call shape and identity without invoking an export. */
function verifiedFunction(
  module: UnknownRecord,
  bindings: ReadonlyMap<string, string>,
  name: string,
  arity: number,
): InstalledComfyFunction | null {
  const alias = bindings.get(name);
  if (!alias) return null;
  const seen = new Set<InstalledComfyFunction>();
  let selected: InstalledComfyFunction | null = null;
  for (const [key, property] of Object.entries(Object.getOwnPropertyDescriptors(module))) {
    const value: unknown = property.value;
    if (typeof value !== 'function' || value.name !== name) continue;
    const fn = value as InstalledComfyFunction;
    seen.add(fn);
    if (key === alias && value.length === arity) selected = fn;
  }
  return seen.size === 1 ? selected : null;
}
/** A declared public export cannot fall through to a private copy if the live binding is invalid. */
export function exportsComfyNodeData(source: string): boolean {
  return installedExports(source)?.has(comfyRuntimeFunctionName.nodeData) ?? false;
}

/** Check the vendor's linked primitives before evaluating an installed renderer. */
export function comfyVueFactoryExport(source: string): string | null {
  const bindings = installedExports(source);
  if (
    !bindings?.has(comfyRuntimeFunctionName.render) ||
    !bindings.has(comfyRuntimeFunctionName.createVNode)
  )
    return null;
  return bindings.get(comfyRuntimeFunctionName.componentFactory) ?? null;
}

/** Require the vendor's linked render and vnode primitives, including its component factory. */
export function resolveComfyVueRenderRuntime(
  module: UnknownRecord,
  source: string,
): ComfyVueRenderRuntime | null {
  const bindings = installedExports(source);
  if (
    !bindings ||
    !verifiedFunction(module, bindings, comfyRuntimeFunctionName.componentFactory, 2)
  )
    return null;
  const render = verifiedFunction(module, bindings, comfyRuntimeFunctionName.render, 0);
  const h = verifiedFunction(module, bindings, comfyRuntimeFunctionName.createVNode, 3);
  if (!render || !h) return null;
  return {
    render: (vnode, target) => {
      render(vnode, target);
    },
    h: (component, props, children) =>
      children === undefined ? h(component, props) : h(component, props, children),
  };
}

/** Require a single proven extraction function at the alias published by this chunk. */
export function resolveComfyNodeDataFunction(
  module: UnknownRecord,
  source: string,
): InstalledComfyFunction | null {
  const bindings = installedExports(source);
  return bindings ? verifiedFunction(module, bindings, comfyRuntimeFunctionName.nodeData, 1) : null;
}

/** Resolve only the installed zero-argument graph-wide scheduler. */
export function resolveComfySlotLayoutFunction(
  module: UnknownRecord,
  source: string,
): InstalledComfyFunction | null {
  const bindings = installedExports(source);
  return bindings
    ? verifiedFunction(module, bindings, comfyRuntimeFunctionName.slotLayout, 0)
    : null;
}

/** Recognize the one module that declares Comfy's node menu opener. */
export function declaresComfyNodeMenu(source: string): boolean {
  return source.includes('function ' + comfyRuntimeFunctionName.nodeMenu + '(');
}

/** The event comes first on every Comfy. What follows names a field, in one argument or in two. */
export function resolveComfyNodeMenuFunction(
  module: UnknownRecord,
  source: string,
): InstalledComfyFunction | null {
  const bindings = installedExports(source);
  if (!bindings) return null;
  const { nodeMenu } = comfyRuntimeFunctionName;
  return (
    verifiedFunction(module, bindings, nodeMenu, 2) ??
    verifiedFunction(module, bindings, nodeMenu, 3)
  );
}

/** Require the zero-argument scheduler to enumerate the installed layout's node ids. */
export function isGlobalSlotOwner(source: string): boolean {
  const declaration = 'function ' + comfyRuntimeFunctionName.slotLayout + '()';
  const start = source.indexOf(declaration);
  if (start < 0 || source.lastIndexOf(declaration) !== start) return false;
  const body = source.slice(start, start + 512).split('}')[0];
  return !!body?.includes('.getNodeIds()') && body.includes('scheduleSlotLayoutSync(');
}

/** The converter extracts fields and graph identity from the node it receives. */
export function isNodeDataOwner(source: string): boolean {
  const declaration = 'function ' + comfyRuntimeFunctionName.nodeData + '(';
  const start = source.indexOf(declaration);
  if (start < 0 || source.lastIndexOf(declaration) !== start) return false;
  const body = source.slice(start + declaration.length, start + 1024);
  const argument = /^([\w$]+)\)\{/.exec(body)?.[1];
  return !!argument && body.includes(argument + '.graph') && body.includes(argument + '.widgets');
}
