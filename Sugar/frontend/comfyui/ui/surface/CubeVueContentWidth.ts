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
/** Measure available content width on the installed Vue Cube card. */

import { comfyNodeInputs } from '../graph/ComfyNodeSockets.js';
import { comfyNodeSize } from '../graph/ComfyNodeSize.js';
import type { CubeNode } from '../cube/node/ComfyCubeNodeFactory.js';
import { CUBE_INPUT_GUTTER_WIDTH } from './CubePortGutterLayout.js';
import { CUBE_VUE_CONTENT_HORIZONTAL_INSET } from './CubeSurfaceGeometry.js';

/** Exclude only input labels because output slots overlay the preview's right rail. */
export function resolveCubeVueContentWidth(node: CubeNode): number {
  const inputGutterWidth = comfyNodeInputs(node).length > 0 ? CUBE_INPUT_GUTTER_WIDTH : 0;
  return Math.max(
    1,
    Number(comfyNodeSize(node)[0]) - CUBE_VUE_CONTENT_HORIZONTAL_INSET - inputGutterWidth,
  );
}
