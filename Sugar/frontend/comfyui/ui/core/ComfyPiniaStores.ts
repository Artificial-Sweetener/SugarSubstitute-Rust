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
/** Resolve ComfyUI's own stores on its mounted Vue application. */
import { isRecord, type UnknownRecord } from '../types/common.js';
import { queryVueMount, queryVueMounts, mountedVueApplication } from './ComfyVueMount.js';

type NativeStore =
  | 'command'
  | 'keybinding'
  | 'executionError'
  | 'errorOverlay'
  | 'queue'
  | 'nodeData'
  | 'nodeDef'
  | 'widgetValue'
  | 'widgetHeight'
  | 'canvas';

/** Each consumer observes the current map, including store replacement after initial mount. */
export function mountedComfyStore(root: Element | null, store: NativeStore): unknown {
  return applicationComfyStore(root ? mountedVueApplication(root) : null, store);
}

/**
 * Resolve a store of ComfyUI's own application: the first mounted application whose Pinia holds
 * it. Other applications on the page, SugarCubes' choosers among them, hold no ComfyUI store.
 */
export function hostComfyStore(document: Document, store: NativeStore): unknown {
  for (const root of queryVueMounts(document)) {
    const found = mountedComfyStore(root, store);
    if (found != null) return found;
  }
  return null;
}

/**
 * Hand over a store of ComfyUI's own application: at once when it exists, otherwise when ComfyUI
 * creates it. ComfyUI creates a store the first time something uses it, and a ComfyUI without the
 * store never calls back. The returned function withdraws the request.
 */
export function whenHostComfyStore(
  document: Document,
  store: string,
  found: (store: unknown) => void,
): () => void {
  const mount = queryVueMount(document);
  const pinia = mount ? applicationPinia(mountedVueApplication(mount), store) : null;
  if (!pinia) return () => undefined;
  let waiting = true;
  const existing = pinia._s instanceof Map ? (pinia._s.get(store) as unknown) : null;
  if (existing != null) {
    waiting = false;
    found(existing);
  } else if (typeof pinia.use === 'function')
    pinia.use((created: { readonly store: unknown }) => {
      if (!waiting || !isRecord(created.store) || created.store.$id !== store) return;
      waiting = false;
      found(created.store);
    });
  return () => {
    waiting = false;
  };
}

/** Resolve a store of the application that mounted `component`, a Comfy Vue component instance. */
export function componentComfyStore(component: unknown, store: NativeStore): unknown {
  const context = isRecord(component) ? component.appContext : null;
  return applicationComfyStore(isRecord(context) ? context.app : null, store);
}

function applicationComfyStore(vue: unknown, store: NativeStore): unknown {
  const stores = applicationPinia(vue, store)?._s;
  return stores instanceof Map ? stores.get(store) : null;
}

function applicationPinia(vue: unknown, store: string): UnknownRecord | null {
  // Command discovery validates each reactive property before reading its current value again.
  const child = (parent: unknown, property: (record: UnknownRecord) => unknown): unknown => {
    if (!isRecord(parent)) return null;
    const value = property(parent);
    return store === 'command' && isRecord(value) ? property(parent) : value;
  };
  const config = child(vue, (app) => app.config);
  const globals = child(config, (record) => record.globalProperties);
  const pinia = child(globals, (record) => record.$pinia);
  return isRecord(pinia) ? pinia : null;
}

/**
 * Ask the host combo to match an event, respecting reserved text input and unbound defaults.
 *
 * Comfy reserves every key pressed without Ctrl, Cmd or Alt for the text field that has focus, so
 * typing is answered from the event alone and never reads the host's stores.
 */
export function matchesComfyBinding(
  document: Document,
  event: KeyboardEvent,
  primary: string,
  fallback: string,
): boolean {
  const target = event.composedPath()[0];
  const editingText =
    target instanceof HTMLElement && (target.isContentEditable || target.matches('textarea,input'));
  if (editingText && !event.ctrlKey && !event.metaKey && !event.altKey) return false;
  const store = hostComfyStore(document, 'keybinding');
  if (!isRecord(store) || typeof store.getKeybindingByCommandId !== 'function') return false;
  const binding: unknown =
    store.getKeybindingByCommandId(primary) ?? store.getKeybindingByCommandId(fallback);
  if (!isRecord(binding) || binding.targetElementId || !isRecord(binding.combo)) return false;
  const combo = binding.combo;
  const fromEvent: unknown = Reflect.get(combo.constructor, 'fromEvent');
  if (typeof fromEvent !== 'function' || typeof combo.equals !== 'function') return false;
  const pressed: unknown = fromEvent(event);
  if (!isRecord(pressed) || pressed.isModifier) return false;
  if (editingText && pressed.isReservedByTextInput) return false;
  return combo.equals(pressed) === true;
}
