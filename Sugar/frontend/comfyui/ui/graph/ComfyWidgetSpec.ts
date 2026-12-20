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
/** Read a single live field specification when the node definition omits its constraints. */
import { isRecord, type UnknownRecord } from '../types/common.js';
import type { ComfyWidget } from '../types/graph.js';

/** Preserve a single live numeric specification when the constructor omits its constraints. */
export function comfyWidgetSpec(widget: ComfyWidget): UnknownRecord | undefined {
  const spec = widget.spec;
  return isRecord(spec) ? spec : undefined;
}
