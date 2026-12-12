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
/** Resolve native command, queue, node data, node definition, field value and canvas stores on the caller's mounted Vue application. */
import { isRecord, type UnknownRecord } from '../types/common.js';
import { queryVueMount, mountedVueApplication } from './ComfyVueMount.js';

type NativeStore =
  | 'command'
  | 'keybinding'
  | 'executionError'
  | 'queue'
  | 'nodeData'
  | 'nodeDef'
  | 'widgetValue'
  | 'canvas';

/** Each consumer observes the current map, including store replacement after initial mount. */
export function mountedComfyStore(root: Element | null, store: NativeStore): unknown {
  return applicationComfyStore(root ? mountedVueApplication(root) : null, store);
}

/** Resolve a store of the application that mounted `component`, a Comfy Vue component instance. */
export function componentComfyStore(component: unknown, store: NativeStore): unknown {
  const context = isRecord(component) ? component.appContext : null;
  return applicationComfyStore(isRecord(context) ? context.app : null, store);
}

function applicationComfyStore(vue: unknown, store: NativeStore): unknown {
  // Command discovery validates each reactive property before reading its current value again.
  const child = (parent: unknown, property: (record: UnknownRecord) => unknown): unknown => {
    if (!isRecord(parent)) return null;
    const value = property(parent);
    return store === 'command' && isRecord(value) ? property(parent) : value;
  };
  const config = child(vue, (app) => app.config);
  const globals = child(config, (record) => record.globalProperties);
  const pinia = child(globals, (record) => record.$pinia);
  const stores = isRecord(pinia) ? pinia._s : null;
  return stores instanceof Map ? stores.get(store) : null;
}

/** Ask the host combo to match an event, respecting reserved text input and unbound defaults. */
export function matchesComfyBinding(
  document: Document,
  event: KeyboardEvent,
  primary: string,
  fallback: string,
): boolean {
  const store = mountedComfyStore(queryVueMount(document, true), 'keybinding');
  if (!isRecord(store) || typeof store.getKeybindingByCommandId !== 'function') return false;
  const binding: unknown =
    store.getKeybindingByCommandId(primary) ?? store.getKeybindingByCommandId(fallback);
  if (!isRecord(binding) || binding.targetElementId || !isRecord(binding.combo)) return false;
  const combo = binding.combo;
  const fromEvent: unknown = Reflect.get(combo.constructor, 'fromEvent');
  if (typeof fromEvent !== 'function' || typeof combo.equals !== 'function') return false;
  const pressed: unknown = fromEvent(event);
  if (!isRecord(pressed) || pressed.isModifier) return false;
  const target = event.composedPath()[0];
  if (
    target instanceof HTMLElement &&
    (target.isContentEditable || target.matches('textarea,input')) &&
    pressed.isReservedByTextInput
  )
    return false;
  return combo.equals(pressed) === true;
}
