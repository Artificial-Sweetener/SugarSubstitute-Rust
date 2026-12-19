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
/** Read the private mount handles Vue attaches to Comfy's DOM elements. */

const MOUNT_ID = 'vue-app';

/** Locate the application by native document ID in the caller's document. */
export function vueMountById(document: Document): HTMLElement | null {
  return document.getElementById(MOUNT_ID);
}

/** Query the application mount by its native document ID. */
export function queryVueMount(root: ParentNode): HTMLElement | null {
  return root.querySelector<HTMLElement>(`#${MOUNT_ID}`);
}

/**
 * Every application mount in `root`: the native ID first, then each element Vue marked when it
 * mounted an application. Other applications share the marker, so a caller verifies what it finds.
 */
export function queryVueMounts(root: ParentNode): HTMLElement[] {
  const byId = queryVueMount(root);
  const marked = [...root.querySelectorAll<HTMLElement>('[data-v-app]')];
  return byId ? [byId, ...marked.filter((element) => element !== byId)] : marked;
}

/** Read the current render tree each time the caller inspects a mount. */
export function mountedVueTree(root: object): unknown {
  return Reflect.get(root, '_vnode');
}

/** Read development component ancestry while allowing production Vue to omit the handle. */
export function mountedVueParent(root: object): unknown {
  return Reflect.get(root, '__vueParentComponent');
}

/** Read the application on the caller's selected mount, preserving native object identity. */
export function mountedVueApplication(root: object): unknown {
  return Reflect.get(root, '__vue_app__');
}
