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
/** Invalidate both native graph layers and retain the graph fallback used by workflow history. */
import { captureComfyHistoryMethod } from './ComfyHistoryMethod.js';
import type { UnknownRecord } from '../types/common.js';
import type { ComfyGraph } from '../types/graph.js';

type DrawableGraph = Pick<ComfyGraph, 'setDirtyCanvas'>;

/** Invalidate foreground and background on a required, already-resolved graph. */
export function redrawComfyGraph(graph: DrawableGraph): void {
  graph.setDirtyCanvas?.(true, true);
}

/** Preserve callers that can run before a graph has been attached. */
export function redrawAttachedComfyGraph(graph: DrawableGraph | null | undefined): void {
  if (graph != null) redrawComfyGraph(graph);
}

/** Select the graph capability at history installation and follow later hook replacements. */
export function captureComfyGraphRedraw(graph: UnknownRecord) {
  return captureComfyHistoryMethod(graph, 'setDirtyCanvas');
}
