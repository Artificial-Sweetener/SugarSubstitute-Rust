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
/** Read the displayed native graph for Cube commands and root-only workflow surfaces. */
import { displayedComfyCanvasGraph } from '../graph/ComfyActiveGraph.js';
import { optionalComfyApplicationCanvas } from '../core/ComfyApplicationCanvas.js';
import { optionalComfyApplicationGraph } from '../core/ComfyApplicationGraph.js';
import type { ComfyCanvasSelection } from '../graph/ComfyCanvasSelection.js';
import type { ComfyApplication } from '../types/graph.js';

/** Native editor canvas used by commands, chrome and workflow menus in either renderer. */
export interface ComfyEditorCanvas extends ComfyCanvasSelection {
  graph?: object;
  subgraph?: object;
}

/** Use the displayed nested graph before the root and read each host getter only as needed. */
export function displayedEditorGraph(canvas: ComfyEditorCanvas): object | null {
  return canvas.subgraph ?? canvas.graph ?? null;
}

/** Reconcile root-only surfaces against the current canvas after host graph replacement. */
export function isInsideComfyEditor(app: ComfyApplication | null | undefined): boolean {
  return (
    !!displayedComfyCanvasGraph(optionalComfyApplicationCanvas(app)) &&
    displayedComfyCanvasGraph(optionalComfyApplicationCanvas(app)) !==
      optionalComfyApplicationGraph(app)
  );
}
