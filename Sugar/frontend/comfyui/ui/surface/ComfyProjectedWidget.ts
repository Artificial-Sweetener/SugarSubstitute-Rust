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

interface StoredView {
  readonly id: string;
  readonly context: unknown;
  readonly reader: unknown;
  readonly render: unknown;
  readonly store: UnknownRecord;
  readonly state: UnknownRecord;
  readonly widget: ComfyProjectedWidget;
}
const storedViews = new WeakMap<ComfyMountedInstance, StoredView>();
const MAX_PROMOTIONS = 16;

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
  if (isRecord(props.widget)) {
    storedViews.delete(component);
    return props.widget;
  }
  const id = props.widgetId;
  if (typeof id === 'string') {
    try {
      const found = storedWidget(component, id);
      if (found) return found;
    } catch {
      // A retired Pinia instance can reject reads during a field remount.
    }
  }
  storedViews.delete(component);
  return {};
}

/**
 * The height the user dragged the field's row to, or null while the row fills its card. Comfy
 * keeps such heights from frontend 1.61, in a store of their own beside the widgets.
 */
export function comfyWidgetUserHeight(component: ComfyMountedInstance): number | null {
  const id = mountedVueProps(component).widgetId;
  const heights = componentComfyStore(component, 'widgetHeight');
  if (typeof id !== 'string' || !isRecord(heights) || typeof heights.get !== 'function')
    return null;
  const chosen = storeCall(heights, 'get', id);
  return isRecord(chosen) && typeof chosen.height === 'number' ? chosen.height : null;
}

function storedWidget(component: ComfyMountedInstance, id: string): ComfyProjectedWidget | null {
  const values = componentComfyStore(component, 'widgetValue');
  const address = storedWidgetAddress(id);
  if (
    !address ||
    !isRecord(values) ||
    values.$id !== 'widgetValue' ||
    typeof values.getWidget !== 'function' ||
    typeof values.getWidgetRenderState !== 'function'
  )
    return null;
  const state = storeCall(values, 'getWidget', id);
  if (!isRecord(state) || typeof state.name !== 'string') return null;
  const context = component.appContext;
  const reader = values.getWidget;
  const render = values.getWidgetRenderState;
  const known = storedViews.get(component);
  if (
    known?.id === id &&
    known.context === context &&
    known.reader === reader &&
    known.render === render &&
    known.store === values &&
    known.state === state
  )
    return known.widget;
  const read = (resolve: () => unknown): unknown => {
    try {
      if (
        storedViews.get(component)?.widget === view &&
        component.appContext === context &&
        mountedVueProps(component).widgetId === id &&
        values.getWidget === reader &&
        values.getWidgetRenderState === render &&
        componentComfyStore(component, 'widgetValue') === values &&
        values.$id === 'widgetValue' &&
        storeCall(values, 'getWidget', id) === state
      )
        return resolve();
    } catch {
      // Drop the binding below. Only the mounted component can acquire a new one.
    }
    if (storedViews.get(component)?.widget === view) storedViews.delete(component);
    return undefined;
  };
  const host = (): UnknownRecord | null => {
    const nodes = componentComfyStore(component, 'nodeData');
    if (!isRecord(nodes) || nodes.$id !== 'nodeData') return null;
    const raw = address.nodeId;
    let found: UnknownRecord | null = null;
    // Comfy keys its node store by the node's own id, a number wherever the id reads as one.
    for (const nodeId of /^-?\d+$/u.test(raw) ? [Number(raw), raw] : [raw]) {
      const node = storeCall(nodes, 'getNode', address.graphId, nodeId);
      if (isRecord(node)) {
        if (found && found !== node) return null;
        found = node;
      }
    }
    return found;
  };
  const view: ComfyProjectedWidget = {
    get name() {
      return read(() => state.name);
    },
    get label() {
      return read(() => state.label);
    },
    get type() {
      return read(() => state.type);
    },
    get value() {
      return read(() => state.value);
    },
    get options() {
      return read(() => {
        const options = isRecord(state.options) ? state.options : {};
        return state.disabled === true ? { ...options, disabled: true } : options;
      });
    },
    get spec() {
      return read(() => storedSpec(component, values, id, host));
    },
    get nodeLocatorId() {
      return read(() => {
        const graphId = host()?.graphId;
        if (typeof graphId !== 'string') return undefined;
        return graphId !== address.graphId ? `${graphId}:${address.nodeId}` : address.nodeId;
      });
    },
  };
  storedViews.set(component, { context, reader, render, id, store: values, state, widget: view });
  return view;
}

/** The input spec Comfy draws a stored widget from: its own, its promoted source's, or its node's. */
function storedSpec(
  component: ComfyMountedInstance,
  values: unknown,
  id: string,
  host: () => UnknownRecord | null,
): unknown {
  const visited = new Set<string>();
  let source = id;
  for (;;) {
    if (visited.has(source) || visited.size > MAX_PROMOTIONS) return undefined;
    visited.add(source);
    const render = storeCall(values, 'getWidgetRenderState', source);
    if (isRecord(render) && isRecord(render.spec)) return render.spec;
    const promotion = isRecord(render) ? render.promotion : null;
    if (!isRecord(promotion)) break;
    const next = promotion.sourceWidgetId;
    if (typeof next !== 'string' || !storedWidgetAddress(next)) return undefined;
    source = next;
  }
  if (source !== id) return undefined;
  const type = host()?.type;
  const state = storeCall(values, 'getWidget', id);
  const definitions = componentComfyStore(component, 'nodeDef');
  const byName =
    isRecord(definitions) && definitions.$id === 'nodeDef' ? definitions.nodeDefsByName : null;
  const definition =
    isRecord(byName) && typeof type === 'string' && Object.hasOwn(byName, type)
      ? byName[type]
      : null;
  const inputs = isRecord(definition) ? definition.inputs : null;
  return isRecord(inputs) &&
    isRecord(state) &&
    typeof state.name === 'string' &&
    Object.hasOwn(inputs, state.name)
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

function storeCall(
  store: unknown,
  method: 'getWidget' | 'getWidgetRenderState' | 'getNode' | 'get',
  ...args: unknown[]
): unknown {
  if (!isRecord(store)) return undefined;
  const call = store[method];
  return typeof call === 'function' ? Reflect.apply(call, store, args) : undefined;
}
