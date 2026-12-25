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
/** Paint identified action and choice menus from one PhotoPro surface contract. */

import { comfyRekaMenuParts } from '../../core/ComfyMenuParts.js';
import { ownedMenuCss } from '../../menus/MenuTokens.js';

/** Give every ordinary menu Photoshop's light, square presentation. */
export function photoProMenuCss(): string {
  const surface =
    'html[data-sc-visual-style="photopro"] :is([data-sc-menu-surface="actions"],[data-sc-menu-surface="choices"][data-sc-style-popup])';
  const row = `${surface} :is([role^="menuitem"],[role="option"])`;
  return `
    ${ownedMenuCss('photopro', surface, row)}
    ${surface} { color-scheme:light; }
    ${surface} [data-testid="widget-select-default-viewport"] { gap:0; padding:0; }
    ${row} {
      position:relative; display:flex; align-items:center; gap:7px; border:0; outline-offset:-1px;
    }
    ${row}:is([aria-checked="true"],[aria-selected="true"],${comfyRekaMenuParts.checked})::before {
      content:'✓'; position:absolute; left:5px; color:var(--sc-menu-text);
    }
    ${surface} [role="option"] > [aria-hidden="true"] { display:none; }
    ${surface} [role="option"] > :not([aria-hidden="true"]) { color:var(--sc-menu-text) !important; opacity:1; }
    ${surface} [role="option"][aria-disabled="true"] > :not([aria-hidden="true"]) { color:var(--sc-menu-text-disabled) !important; }
    ${surface} [role="separator"] {
      height:1px !important; margin:3px 0 !important; background:var(--sc-menu-separator) !important;
    }
  `;
}
