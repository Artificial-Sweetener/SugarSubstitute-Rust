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
/** Match Substitute's seed editor geometry and shared themed interaction tokens. */

import { COMFY_VALUE_CONTROL } from '../../core/ComfyNodeCardLandmarks.js';
import { comfyVueComponent } from '../../core/ComfyVueComponents.js';
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';
import { fieldLayoutSelectors } from './NativeFieldLayoutStyles.js';
import { CARD_FIELD_SCOPE } from './NativeFieldRowStyles.js';

/** Style only recognized native seed fields in both graph and masonry. */
export function nativeSeedCss(): string {
  return `
    [data-sc-number-spinner][data-sc-seed-box] { position:relative; box-sizing:border-box; width:192px; max-width:100%; min-width:60px; padding-right:46px; overflow:visible; font-variant-numeric:tabular-nums; }
    ${fieldLayoutSelectors(CARD_FIELD_SCOPE, `[data-sc-style-row][data-sc-style-widget^="${comfyVueComponent.widgetNumber}"]`, ' > [data-sc-style-value]:has([data-sc-seed-box])')} { flex:0 1 192px; width:192px; min-width:60px; max-width:100%; }
    [data-sc-seed-box] [data-sc-number-increment], [data-sc-seed-box] [data-sc-number-decrement],
    [data-sc-seed-box] ${COMFY_VALUE_CONTROL} { display:none; }
    [data-sc-seed-box] [data-sc-number-input] { text-align:left; font:inherit; }
    [data-sc-seed-split] { position:absolute; z-index:11; right:0; top:0; bottom:0; width:46px; display:flex; }
    [data-sc-seed-split] > button { padding:0; min-width:0; height:100%; border:0; border-radius:0; background:transparent; color:var(--sc-text,var(${comfyStyleProperty.foregroundColor},#ddd)); display:flex; align-items:center; justify-content:center; cursor:default; transition:background-color var(--sc-motion-fast) var(--sc-motion-ease); }
    [data-sc-seed-toggle] { width:28px; }
    [data-sc-seed-menu] { width:18px; border-radius:0 var(--sc-field-radius,4px) var(--sc-field-radius,4px) 0 !important; }
    [data-sc-seed-menu] > span { width:12px; height:12px; }
    [data-sc-seed-icon] { width:16px; height:16px; flex:none; background:currentColor; mask:var(--sc-seed-icon) center / contain no-repeat; }
    [data-sc-seed-split] button:hover { background:var(--sc-surface-hover); }
    [data-sc-seed-split] button:active { background:var(--sc-surface-pressed); }
    [data-sc-seed-split] button:focus-visible { outline:2px solid var(--sc-brand-border); outline-offset:-2px; }
    [data-sc-seed-split] button:disabled { opacity:.4; }
  `;
}
