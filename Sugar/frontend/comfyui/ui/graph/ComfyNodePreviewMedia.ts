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
/** Access native image state shared by projected, graph and output-canvas previews. */
import type { ComfyNode } from '../types/graph.js';

/** Preserve the host's live array, re-reading it after validating the native getter. */
export function nativeNodePreviewImages(node: ComfyNode): unknown[] {
  return Array.isArray(node.imgs) ? node.imgs : [];
}

/** Detect native card media that must retain Comfy's authored preview allocation. */
export function hasNativePreviewMedia(node: ComfyNode): boolean {
  const imgs = Reflect.get(node, 'imgs');
  const animatedImages = Reflect.get(node, 'animatedImages');
  return (
    (Array.isArray(imgs) && imgs.length > 0) ||
    (Array.isArray(animatedImages) && animatedImages.length > 0)
  );
}

/** Temporarily suppress native preview drawing, restoring inherited and owned properties. */
export function withHiddenNodePreviewMedia<Result>(node: ComfyNode, draw: () => Result): Result {
  const keys = ['imgs', 'animatedImages'] as const;
  const remembered = keys.map((key) => {
    const hidden: unknown[] = [];
    const entry = { key, value: Reflect.get(node, key), owned: Object.hasOwn(node, key), hidden };
    Reflect.set(node, key, hidden);
    return entry;
  });
  try {
    return draw();
  } finally {
    for (const { key, value, owned, hidden } of remembered) {
      // Media the host assigned during the draw is newer than what was remembered and stays.
      if (Reflect.get(node, key) !== hidden) continue;
      Reflect.set(node, key, value);
      if (!owned) Reflect.deleteProperty(node, key);
    }
  }
}
