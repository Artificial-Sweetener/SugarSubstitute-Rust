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
/** Resolve the graph displayed by the native canvas for graph-scoped work. */
import { optionalComfyApplicationCanvas } from '../core/ComfyApplicationCanvas.js';
import { optionalComfyApplicationGraph } from '../core/ComfyApplicationGraph.js';
import { isRecord, type UnknownRecord } from '../types/common.js';
import type { ComfyApplication, ComfyCanvas, ComfyGraph } from '../types/graph.js';

/** Read a required canvas and consult the caller's root only when the graph is absent. */
export function comfyCanvasGraphOr<Root>(
  canvas: Pick<ComfyCanvas, 'graph'>,
  root: () => Root,
): ComfyGraph | Root {
  return canvas.graph ?? root();
}

/** An application may have no mounted canvas while Comfy initializes or changes the workflow. */
export function activeComfyGraph(
  app: ComfyApplication | null | undefined,
  root: () => ComfyGraph | undefined = () => optionalComfyApplicationGraph(app),
): ComfyGraph | undefined {
  const canvas = optionalComfyApplicationCanvas(app);
  return canvas == null ? root() : comfyCanvasGraphOr(canvas, root);
}

/** Runtime adapters validate the live field and reread it after a successful check. */
export function comfyRecordCanvasGraphOr<Root>(
  canvas: UnknownRecord,
  root: Root,
): UnknownRecord | Root {
  return isRecord(canvas.graph) ? canvas.graph : root;
}

/** Observe a displayed graph without substituting the workflow root during a canvas switch. */
export function displayedComfyCanvasGraph<Graph>(
  canvas: { readonly graph?: Graph } | null | undefined,
): Graph | undefined {
  return canvas?.graph;
}
