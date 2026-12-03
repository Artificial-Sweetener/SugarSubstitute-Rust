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
/** Resolve canonical native widget rows through their own mounted Vue boundary. */
import { mountedVueComponent, mountedVueProps } from './ComfyMountedComponent.js';
import { comfyProjectedWidget } from './ComfyProjectedWidget.js';
import { comfyVueComponent } from '../core/ComfyVueComponents.js';
import { mountedVueTree } from '../core/ComfyVueMount.js';
import { COMFY_CARD_FIELDS, COMFY_NODE_CARD } from '../core/ComfyNodeCardLandmarks.js';
import { ComfyNodeVNodeIndex, findVueComponents, mountedComponentSubtree, vueTreeElement, } from './ComfyVueTree.js';
import { NATIVE_FIELD_COMPONENTS } from './appearance/NativeFieldPresentation.js';
import { FORWARDED_FIELD_ATTRIBUTE } from './ComfyForwardedFieldLists.js';
/** Share identified row lookup between native appearance consumers without graph candidate discovery. */
export function nativeNodeFieldRows(root, nodes = new ComfyNodeVNodeIndex()) {
    const card = root.matches(COMFY_NODE_CARD)
        ? root
        : root.querySelector(COMFY_NODE_CARD);
    const rows = new Map();
    const vnodeRoot = root.querySelector('.sugarcubes-cube-face__native-card-mount') ?? card;
    const localVNode = vnodeRoot ? mountedVueTree(vnodeRoot) : null;
    const vnode = localVNode ?? (card ? nodes.resolve(card) : null);
    if (vnode)
        for (const container of findVueComponents(vnode, comfyVueComponent.nodeWidgets)) {
            const component = mountedVueComponent(container), tree = mountedComponentSubtree(component);
            if (!(vueTreeElement(tree) instanceof HTMLElement))
                continue;
            for (const child of findVueComponents(container, [
                ...NATIVE_FIELD_COMPONENTS,
                comfyVueComponent.widgetToggle,
            ])) {
                const instance = mountedVueComponent(child), props = mountedVueProps(instance), widget = comfyProjectedWidget(props), subtree = mountedComponentSubtree(instance);
                if (!(vueTreeElement(subtree) instanceof HTMLElement) || typeof widget.name !== 'string')
                    continue;
                const element = vueTreeElement(subtree);
                // A newer host groups rows into sections inside the list; the field's row is its own
                // nearest row, and the list's direct child where the host draws no such row.
                let row = element.closest(COMFY_CARD_FIELDS.row) ?? element;
                const list = vueTreeElement(tree);
                if (!(list instanceof HTMLElement) || !list.contains(row))
                    continue;
                if (!row.matches(COMFY_CARD_FIELDS.row))
                    while (row.parentElement && row.parentElement !== list)
                        row = row.parentElement;
                rows.set(widget.name, row);
            }
        }
    // A field forwarded from another node is its own list, named for the field it stands in for.
    for (const forwarded of root.querySelectorAll('[' + FORWARDED_FIELD_ATTRIBUTE + ']')) {
        const name = forwarded.getAttribute(FORWARDED_FIELD_ATTRIBUTE);
        const row = forwarded.querySelector(COMFY_CARD_FIELDS.row);
        if (name && row)
            rows.set(name, row);
    }
    if (card)
        for (const row of card.querySelectorAll('[data-sc-style-row]')) {
            if (row.closest(COMFY_NODE_CARD) !== card)
                continue;
            const label = row.querySelector(COMFY_CARD_FIELDS.label)?.textContent?.trim();
            const control = row.querySelector('[role="combobox"][aria-label], [aria-label]');
            const name = control?.getAttribute('aria-label');
            if (name)
                rows.set(name, row);
            else if (label)
                rows.set(label, row);
        }
    return rows;
}
