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
/** Native group drawing and dirty snapshots read the same live appearance. */
import type { ComfyGroup } from '../types/graph.js';

/** Read the unmodified foreground color for the dirty snapshot. */
export function comfyGroupColor(group: ComfyGroup) {
  return group.color;
}
/** Read the unmodified background color for the dirty snapshot. */
export function comfyGroupBackground(group: ComfyGroup) {
  return group.bgcolor;
}
/** Pass the native flags to the snapshot sanitizer. */
export function comfyGroupFlags(group: ComfyGroup) {
  return group.flags;
}
/** Read the optional group font size before the renderer applies its minimum. */
export function comfyGroupFontSize(group?: ComfyGroup | null) {
  return group?.font_size;
}

/** Prefer trimmed foreground text, then background text, for the title. */
export function comfyGroupTitleColor(group: ComfyGroup): string {
  const color = typeof group?.color === 'string' ? group.color.trim() : '';
  if (color) return color;
  return typeof group?.bgcolor === 'string' ? group.bgcolor.trim() : '';
}

/** Read the configured group font family at draw time. */
export function comfyGroupFont(liteGraph: LiteGraphHost | null | undefined): string {
  return typeof liteGraph?.GROUP_FONT === 'string' ? liteGraph.GROUP_FONT.trim() : '';
}

/** Resolve the current constructor for both padding and draw hook ownership. */
export function comfyGroupConstructor(liteGraph: LiteGraphHost | null | undefined) {
  return liteGraph?.LGraphGroup;
}
