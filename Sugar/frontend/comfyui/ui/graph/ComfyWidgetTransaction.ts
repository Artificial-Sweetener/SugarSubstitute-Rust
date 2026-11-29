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
/** Capture the native graph history pair used to commit an authoritative widget edit. */
import { isRecord } from '../types/common.js';
import type { ComfyNode } from '../types/graph.js';

/** Resolve history before the editor reads widget state, then bracket only its actual write. */
export function captureComfyWidgetTransaction(node: ComfyNode): (write: () => void) => void {
  const root = isRecord(node.rootGraph) ? node.rootGraph : node.graph;
  const before = root?.beforeChange;
  const after = root?.afterChange;
  if (typeof before !== 'function' || typeof after !== 'function') return (write) => write();
  return (write) => {
    before.call(root);
    try {
      write();
    } finally {
      after.call(root);
    }
  };
}
