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
/** Bind Comfy's subgraph navigation method to the native canvas that supplies it. */
import type { UnknownRecord } from '../types/common.js';

type OpenSubgraph = (graph: object, sourceNode: object) => void;
interface ComfySubgraphCanvas extends UnknownRecord {
  openSubgraph?: OpenSubgraph | null;
}

/** Retain the graph runtime's startup binding or resolve the current method for one user action. */
export function bindComfySubgraphOpener(
  canvas: ComfySubgraphCanvas | undefined,
  lifetime: 'runtime' | 'action',
): OpenSubgraph | undefined {
  const available = canvas?.openSubgraph;
  if (!canvas || typeof available !== 'function') return undefined;
  // Startup historically checks the accessor, then captures its current value. A click samples it once.
  const open = lifetime === 'runtime' ? canvas.openSubgraph : available;
  if (!open) return undefined;
  return (graph, sourceNode) => {
    open.call(canvas, graph, sourceNode);
  };
}
