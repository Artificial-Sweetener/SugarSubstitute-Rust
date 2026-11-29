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
/** Write a mask-only canvas's new size into the live width and height fields that size it. */
import { beginComfyGraphChange, finishComfyGraphChange } from '../../graph/ComfyGraphHistory.js';
import { notifyComfyWidgetChanged } from '../../graph/ComfyWidgetChange.js';
import { findComfyNodeWidget } from '../../graph/ComfyNodeWidgets.js';
/**
 * Commit every authority's fields as one native history step, through each widget's own
 * callback and the node's change notification, as a user edit would.
 */
export class ComfyDimensionAuthorityWriter {
    node;
    root;
    /** Resolve flattened paths through the association inventory and history through the root graph. */
    constructor(node, root) {
        this.node = node;
        this.root = root;
    }
    /** Refuse before changing anything when any authority field is gone. */
    write(nodes, width, height) {
        const fields = nodes.flatMap((item) => {
            const node = this.node(item.node);
            const widthField = node == null ? undefined : findComfyNodeWidget(node, () => item.width);
            const heightField = node == null ? undefined : findComfyNodeWidget(node, () => item.height);
            if (!node || !widthField || !heightField)
                throw new Error('A node that sizes this canvas is no longer in the workflow.');
            return [
                [node, widthField, width],
                [node, heightField, height],
            ];
        });
        const graph = this.root();
        beginComfyGraphChange(graph);
        try {
            for (const [node, widget, value] of fields)
                commit(node, widget, value);
        }
        finally {
            finishComfyGraphChange(graph);
        }
    }
}
/** Apply one value through the widget's callback and the node's widget-change hook. */
function commit(node, widget, value) {
    const previous = widget.value;
    if (previous === value)
        return;
    widget.value = value;
    widget.callback?.(value);
    notifyComfyWidgetChanged(node, widget, value, previous);
}
