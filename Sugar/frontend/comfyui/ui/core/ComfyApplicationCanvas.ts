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
/** Resolve the native editor canvas, retaining the older root graph location. */
import type { ComfyCanvas, ComfyGraph } from '../types/graph.js';

/** Canvas locations exposed by the application across supported editor versions. */
export interface ComfyApplicationCanvasHost {
  readonly canvas?: ComfyCanvas | null;
  readonly graph?: ComfyGraph | null;
}

/** Read only the root graph candidate, allowing viewport pickers to evaluate their remaining candidates. */
export function comfyRootGraphCanvas(
  app: ComfyApplicationCanvasHost | null | undefined,
): ComfyCanvas | undefined {
  return app?.graph?.canvas;
}

/** Prefer the installed application canvas and consult its root graph only when needed. */
export function currentComfyApplicationCanvas(
  app: ComfyApplicationCanvasHost | null | undefined,
): ComfyCanvas | null {
  return app?.canvas ?? comfyRootGraphCanvas(app) ?? null;
}
