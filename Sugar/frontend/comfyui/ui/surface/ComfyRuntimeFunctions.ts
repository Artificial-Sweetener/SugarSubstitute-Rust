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
/** Resolve retained function names from Comfy's installed, minified frontend modules. */
import type { UnknownRecord } from '../types/common.js';

type InstalledComfyFunction = (...args: unknown[]) => unknown;

/** Function names retained by the installed Vue vendor and Comfy node modules. */
export const comfyRuntimeFunctionName = {
  render: 'render',
  createVNode: 'h',
  nodeData: 'extractVueNodeData',
  slotLayout: 'requestSlotLayoutSyncForAllNodes',
} as const;

export interface ComfyVueRenderRuntime {
  render(vnode: unknown, target: HTMLElement): void;
  /** Children are a list of nodes for an element, or named slot functions for a component. */
  h(component: unknown, props: UnknownRecord, children?: unknown): unknown;
}

/** Bind the same unbound native functions for component mounts and Nodes 2. */
export function resolveComfyVueRenderRuntime(module: UnknownRecord): ComfyVueRenderRuntime | null {
  const render = findNamedFunction(module, comfyRuntimeFunctionName.render);
  const h = findNamedFunction(module, comfyRuntimeFunctionName.createVNode);
  if (!render || !h) return null;
  return {
    render: (vnode, target) => {
      render(vnode, target);
    },
    h: (component, props, children) =>
      children === undefined ? h(component, props) : h(component, props, children),
  };
}

/** Resolve the exported node converter before the loader tries its private source form. */
export function resolveComfyNodeDataFunction(module: UnknownRecord): InstalledComfyFunction | null {
  return findNamedFunction(module, comfyRuntimeFunctionName.nodeData);
}

/** Resolve Comfy's optional global socket remeasurement function. */
export function resolveComfySlotLayoutFunction(
  module: UnknownRecord,
): InstalledComfyFunction | null {
  return findNamedFunction(module, comfyRuntimeFunctionName.slotLayout);
}

/** Resolve a minified ESM export by its retained function name. */
function findNamedFunction(
  module: UnknownRecord,
  expectedName: string,
): InstalledComfyFunction | null {
  for (const value of Object.values(module)) {
    if (typeof value === 'function' && value.name === expectedName) {
      return value as InstalledComfyFunction;
    }
  }
  return null;
}
