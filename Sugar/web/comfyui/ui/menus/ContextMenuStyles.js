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
/** Use the frame's menu tokens on the owned Fluent components in every host. */
import { ownedMenuCss } from './MenuTokens.js';
const STYLE_ID = 'sugarcubes-context-menu-styles';
/** The menu rules SugarCubes adds over Fluent's menu components. */
export const contextMenuCss = ownedMenuCss('fluent', 'fluent-menu-list.sc-context-menu', 'fluent-menu-list.sc-context-menu fluent-menu-item');
/** Install the rules once per document. */
export function ensureContextMenuStyles(document) {
    if (document.getElementById(STYLE_ID))
        return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent =
        contextMenuCss +
            `
    /* Fluent end-aligns the accessory in its icon column. An auto margin overrides that alignment. */
    .sc-context-menu:not(fluent-menu-list) [data-sc-shortcut] { margin-inline-start:auto; padding-inline-start:20px; }
    .sc-context-menu [data-sc-shortcut] { opacity:.75; white-space:nowrap; }
    .sc-context-menu [data-sc-shortcut]::after { content:attr(data-sc-shortcut); }
  `;
    document.head.append(style);
}
