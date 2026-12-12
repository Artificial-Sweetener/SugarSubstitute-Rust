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
/** Define the SugarCubes-owned boundary to Comfy's native node renderers. */

import type { ComfyNode } from '../types/graph.js';

/** Release presentation adapters while the native card's callbacks are still mounted. */
export const NATIVE_NODE_CARD_DISPOSE_EVENT = 'sugarcubes-native-node-card-dispose';

export interface NativeNodeCardMount {
  setParked?(parked: boolean): void;
  refresh(): void;
  unmount(): void;
}

export interface NativeNodeCardMountOptions {
  /** A retained workflow owns this mount across graph renderer disposal. */
  workflowOwned?: boolean;
  allowCollapse?: boolean;
  allowRename?: boolean;
  headerAccessory?: HTMLElement;
  presentationGeometry?: boolean;
  preserveNativeBody?: boolean;
  widgetSources?: readonly NativeNodeWidgetSource[];
}

/** Render a boundary-forwarded control with its authoritative owner's native callback. */
export interface NativeNodeWidgetSource {
  node: ComfyNode;
  name: string;
  targetName: string;
}

export interface NativeNodeCardRenderer {
  requestSlotLayoutSync?(): void;
  mount(
    target: HTMLElement,
    node: ComfyNode,
    options?: NativeNodeCardMountOptions,
  ): NativeNodeCardMount;
  dispose(): void;
}
