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
/** Read and temporarily override native widget visibility for projected Cube fields. */
import type { ComfyNode, ComfyWidget } from '../types/graph.js';

/** Comfy's disclosure is open only when its current state is the boolean true. */
export function comfyAdvancedShown(node: ComfyNode): boolean {
  return node.showAdvanced === true;
}

/** Leave graph history, refresh and repeated-selection policy to the control that initiated the edit. */
export function setComfyAdvancedShown(node: ComfyNode, shown: boolean): void {
  node.showAdvanced = shown;
}

/** Keep the host's assignment and deletion semantics, including inherited accessors and thrown reads. */
export function withComfyAdvancedShown<T>(node: ComfyNode, inspect: () => T): T {
  const owned = Object.prototype.hasOwnProperty.call(node, 'showAdvanced');
  const previous = node.showAdvanced;
  node.showAdvanced = true;
  try {
    return inspect();
  } finally {
    if (owned) node.showAdvanced = previous;
    else {
      delete node.showAdvanced;
      // Comfy 1.57 keeps the disclosure behind an accessor: the override was stored, not shadowed.
      if (node.showAdvanced !== previous) node.showAdvanced = previous;
    }
  }
}

/** Capture the node predicate before projecting its flags. Only an explicit false vetoes a widget. */
export function comfyNodeWidgetVisibility(node: ComfyNode): (widget: ComfyWidget) => boolean {
  const predicate = node.isWidgetVisible;
  return (widget) => typeof predicate !== 'function' || predicate.call(node, widget) !== false;
}

/** LiteGraph DOM overlays first honor the widget's own veto, then consult the live node predicate. */
export function comfyDomWidgetVisible(node: ComfyNode, widget: ComfyWidget): boolean {
  const visible = widget.isVisible;
  if (typeof visible === 'function' && visible.call(widget) === false) return false;
  return comfyNodeWidgetVisibility(node)(widget);
}
