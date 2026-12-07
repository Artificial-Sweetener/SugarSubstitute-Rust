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
/** Recover the widget record Comfy publishes on its rendered Vue field components. */
import { componentComfyStore } from '../core/ComfyPiniaStores.js';
import { isRecord, type UnknownRecord } from '../types/common.js';

import { mountedVueProps, type ComfyMountedInstance } from './ComfyMountedComponent.js';

export interface ComfyProjectedWidget extends UnknownRecord {
  options?: unknown;
  value?: unknown;
}

/** A stored widget's id: its root graph, its node and its name, each URI-encoded. */
const STORED_WIDGET_ID = /^([^:]+):([^:]+):([^:]+)$/u;

const storedViews = new WeakMap<object, ComfyProjectedWidget>();

/**
 * Read the field's widget again, preserving accessor replacements and native widget identity.
 *
 * Older hosts hand each field component its widget record. A host that keeps its widgets in a
 * value store hands the component the widget's id instead; the field then reads one live view of
 * the stored widget with the name, label, type, value, options, input spec and node locator the
 * record carried.
 */
export function comfyProjectedWidget(component: ComfyMountedInstance): ComfyProjectedWidget {
  const props = mountedVueProps(component);
  if (isRecord(props.widget)) return props.widget;
  return typeof props.widgetId === 'string' ? storedWidget(component, props.widgetId) : {};
}

function storedWidget(component: ComfyMountedInstance, id: string): ComfyProjectedWidget {
  const values = componentComfyStore(component, 'widgetValue');
  const state = storeCall(values, 'getWidget', id);
  if (!isRecord(state)) return {};
  const known = storedViews.get(state);
  if (known) return known;
  const address = storedWidgetAddress(id);
  const host = (): UnknownRecord | null => {
    if (!address) return null;
    const nodes = componentComfyStore(component, 'nodeData');
    const raw = address.nodeId;
    // Comfy keys its node store by the node's own id, a number wherever the id reads as one.
    for (const nodeId of /^-?\d+$/u.test(raw) ? [Number(raw), raw] : [raw]) {
      const node = storeCall(nodes, 'getNode', address.graphId, nodeId);
      if (isRecord(node)) return node;
    }
    return null;
  };
  const view: ComfyProjectedWidget = {
    get name() {
      return state.name;
    },
    get label() {
      return state.label;
    },
    get type() {
      return state.type;
    },
    get value() {
      return state.value;
    },
    get options() {
      const options = isRecord(state.options) ? state.options : {};
      return state.disabled === true ? { ...options, disabled: true } : options;
    },
    get spec() {
      return storedSpec(component, values, id, host);
    },
    get nodeLocatorId() {
      if (!address) return undefined;
      const graphId = host()?.graphId;
      return typeof graphId === 'string' && graphId !== address.graphId
        ? `${graphId}:${address.nodeId}`
        : address.nodeId;
    },
  };
  storedViews.set(state, view);
  return view;
}

/** The input spec Comfy draws a stored widget from: its own, its promoted source's, or its node's. */
function storedSpec(
  component: ComfyMountedInstance,
  values: unknown,
  id: string,
  host: () => UnknownRecord | null,
): unknown {
  const render = storeCall(values, 'getWidgetRenderState', id);
  if (isRecord(render) && isRecord(render.spec)) return render.spec;
  const promotion = isRecord(render) ? render.promotion : null;
  if (isRecord(promotion) && typeof promotion.sourceWidgetId === 'string')
    return storedSpec(component, values, promotion.sourceWidgetId, () => null);
  const type = host()?.type;
  const state = storeCall(values, 'getWidget', id);
  const definitions = componentComfyStore(component, 'nodeDef');
  const byName = isRecord(definitions) ? definitions.nodeDefsByName : null;
  const definition = isRecord(byName) && typeof type === 'string' ? byName[type] : null;
  const inputs = isRecord(definition) ? definition.inputs : null;
  return isRecord(inputs) && isRecord(state) && typeof state.name === 'string'
    ? inputs[state.name]
    : undefined;
}

/** The root graph and node a stored widget id names, its node id decoded. */
function storedWidgetAddress(id: string): { graphId: string; nodeId: string } | null {
  const match = STORED_WIDGET_ID.exec(id);
  const graphId = match?.[1];
  const nodeId = match?.[2];
  return graphId && nodeId ? { graphId, nodeId: decodeURIComponent(nodeId) } : null;
}

function storeCall(store: unknown, method: string, ...args: unknown[]): unknown {
  if (!isRecord(store)) return undefined;
  const call = store[method];
  return typeof call === 'function' ? Reflect.apply(call, store, args) : undefined;
}
