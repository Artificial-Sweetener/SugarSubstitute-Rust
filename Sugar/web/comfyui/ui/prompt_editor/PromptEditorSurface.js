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
/** Publish identified Cube prompt mounts without discovering graphs from editor DOM activity. */
import { optionalComfyGraphId } from '../graph/ComfyGraphIdentity.js';
import { comfyNodeIdText } from '../graph/ComfyNodeIdentity.js';
import { comfyWidgetName } from '../graph/ComfyNodeWidgets.js';
import { comfyNodeGraph } from '../graph/ComfyNodeGraph.js';
import { setCubePromptWidgetHeight } from '../surface/CubePromptWidgetHeightStore.js';
const owners = new WeakMap();
/** Register the focused component boundary before native Cube cards mount. */
export function registerPromptEditorSurfaceOwner(document, owner) {
    const previous = owners.get(document);
    if (previous && previous !== owner)
        previous.dispose();
    owners.set(document, owner);
    return () => {
        if (owners.get(document) === owner)
            owners.delete(document);
    };
}
/** Mount through an identified renderer boundary; tests and uninitialized hosts retain native controls. */
export function mountPromptEditorSurface(surface) {
    return owners.get(surface.textarea.ownerDocument)?.mount(surface) ?? null;
}
/** Report expired sessions so retained renderer surfaces can reacquire their editor. */
export function refreshPromptEditorSurface(surface) {
    return owners.get(surface.textarea.ownerDocument)?.refresh(surface) ?? false;
}
/** Finish identified prompt construction before its owning presentation is exposed. */
export function whenPromptEditorsPresented(root) {
    return owners.get(root.ownerDocument)?.ready(root) ?? Promise.resolve();
}
/** Persist the editor's own size. The native widget also reserves room for its chrome. */
export function promptFieldLayout({ node, widget }, bind, geometryChanged) {
    const nodeId = comfyNodeIdText(node);
    const name = comfyWidgetName(widget);
    const heightMemory = nodeId && typeof name === 'string' && name
        ? bind?.(JSON.stringify([optionalComfyGraphId(comfyNodeGraph(node)), nodeId, name]))
        : undefined;
    return {
        ...(heightMemory ? { heightMemory } : {}),
        layout: (height) => {
            if (setCubePromptWidgetHeight(widget, height + 20))
                geometryChanged();
        },
    };
}
