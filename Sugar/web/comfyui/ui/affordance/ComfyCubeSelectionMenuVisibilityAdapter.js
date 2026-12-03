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
/** Hide incompatible Comfy context-menu commands for Cube selections. */
import { HiddenComfyControls } from './ComfyControlVisibility.js';
import { closestComfyMenuRow, comfyMenuParts, comfyRekaMenuParts } from '../core/ComfyMenuParts.js';
/** The actions only a node selection's context menu offers. */
const STRUCTURAL_ICONS = 'i[class*="lucide--shrink"], i[class*="lucide--expand"]';
const MENU_ICON_SELECTORS = [
    'i[class*="lucide--shrink"]',
    'i[class*="lucide--expand"]',
    'i[class*="lucide--folder-plus"]',
    'i[class*="lucide--settings-2"]:not(.sugarcubes-configure-cube-command)',
    'i[class*="lucide--info"]',
    'i.pi-info-circle',
];
/** Own reversible visibility changes inside Comfy's transient context menus. */
export class ComfyCubeSelectionMenuVisibilityAdapter {
    #document;
    #hiddenControls = new HiddenComfyControls('selection');
    /** Bind menu adaptation to one document. */
    constructor(documentRef) {
        this.#document = documentRef;
    }
    /** Reconcile context-menu visibility for the current Cube selection state. */
    present(containsCube) {
        if (!containsCube) {
            this.clear();
            return;
        }
        for (const menu of this.#document.querySelectorAll(comfyMenuParts.context)) {
            for (const selector of MENU_ICON_SELECTORS) {
                for (const icon of menu.querySelectorAll(selector)) {
                    const item = closestComfyMenuRow(icon);
                    if (item)
                        this.#hiddenControls.hide(item);
                }
            }
        }
        // Every menu of a newer host is a Reka menu; only one offering structural actions is the
        // selection's context menu.
        for (const menu of this.#document.querySelectorAll(comfyRekaMenuParts.root)) {
            if (!menu.querySelector(STRUCTURAL_ICONS))
                continue;
            for (const selector of MENU_ICON_SELECTORS) {
                for (const icon of menu.querySelectorAll(selector)) {
                    const item = closestComfyMenuRow(icon);
                    if (item)
                        this.#hiddenControls.hide(item);
                }
            }
        }
    }
    /** Restore every host menu item changed by this adapter. */
    clear() {
        this.#hiddenControls.restore();
    }
}
