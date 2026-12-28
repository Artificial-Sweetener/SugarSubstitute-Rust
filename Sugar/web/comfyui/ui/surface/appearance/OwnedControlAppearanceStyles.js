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
/** Share foregrounds, numeric pair geometry and seed accessories across node renderers. */
import { comfyVueComponent } from '../../core/ComfyVueComponents.js';
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';
import { nativeSeedCss } from './NativeSeedStyles.js';
import { fluentHostBorderCss } from './FluentHostBorderStyles.js';
import { CONTROL_HEIGHT, SPINNER_WIDTH, NUMERIC_PAIR_WIDTH, PHOTO_PRO_THUMB_WIDTH, numericSliderCutoff, } from './ControlGeometry.js';
import { fieldLayoutSelectors, FIELD_SOCKET_INSET } from './NativeFieldLayoutStyles.js';
import { CARD_FIELD_SCOPE } from './NativeFieldRowStyles.js';
/** Keep borrowed native controls aligned with their actual owned surface palette. */
export function ensureOwnedControlAppearanceStyles(document) {
    const existing = document.getElementById('sugarcubes-owned-control-appearance');
    if (existing) {
        // Moving a stylesheet makes the browser restyle the whole document, so one that is already
        // last stays where it is.
        if (document.head.lastElementChild !== existing)
            document.head.append(existing);
        return;
    }
    const style = document.createElement('style');
    style.id = 'sugarcubes-owned-control-appearance';
    style.textContent = `
    :is(.sugarcubes-native-node-card, .sugarcubes-native-widget, .sc-field-relation, [data-sc-style-node], [data-sc-style-surface])
      :is(input, textarea, [role="combobox"]):not(.sc-model-field input) {
      color:var(--sc-text,var(${comfyStyleProperty.foregroundColor},#eee));
    }
    ${nativeSeedCss()}
    ${fluentHostBorderCss()}
    ${CARD_FIELD_SCOPE} [data-sc-style-layout]:has([data-sc-field-action]) { display:flex; }
    ${CARD_FIELD_SCOPE} [data-sc-style-layout] > [data-sc-style-caption]:has(~ [data-sc-field-action], ~ * [data-sc-field-action]) { display:none; }
    ${fieldLayoutSelectors(CARD_FIELD_SCOPE, '[data-sc-style-row]', ' > [data-sc-style-value]:is([data-sc-field-action], :has([data-sc-field-action]))')} { flex:1 1 auto; width:100%; max-width:none; margin:0; grid-column:1 / -1; }
    ${CARD_FIELD_SCOPE} [data-sc-style-inline-label]:has(~ [data-sc-field-action]) { display:none; }
    [data-sc-style-inline-frame]:has(> [data-sc-field-action]) { padding-block:0; }
    [data-sc-field-action] { display:flex; align-items:center; gap:4px; min-width:0; }
    [data-sc-style-inline-frame] > [data-sc-field-action] { flex:1 1 auto; margin:0; height:auto; }
    /* A host may size a value from a hidden copy of its text and lay the input over it; here the
       input takes what the button leaves. */
    [data-sc-field-action]::before { display:none; }
    [data-sc-field-action] > input { position:static; flex:1 1 0; width:0; min-width:0 !important; height:${CONTROL_HEIGHT}; box-sizing:border-box; padding-block:0; text-overflow:ellipsis; }
    [data-sc-field-action] > [data-sc-button] { flex:none; margin:0; padding:0 6px; height:${CONTROL_HEIGHT}; min-height:0; font:inherit; }
    /* A host may take the least width from everything in a value, which Fluent gives its buttons. */
    [data-sc-field-action] > fluent-button { min-width:96px; }
    [data-sc-number-pair] { display:flex; align-items:center; justify-content:flex-end; min-width:0; gap:6px; }
    [data-sc-number-pair] > :first-child { width:${SPINNER_WIDTH}; min-width:${SPINNER_WIDTH}; flex:0 0 ${SPINNER_WIDTH}; }
    [data-sc-number-slider] { width:120px; min-width:40px; max-width:120px; flex:1 1 120px; }
    ${fieldLayoutSelectors(CARD_FIELD_SCOPE, `[data-sc-style-row][data-sc-style-widget^="${comfyVueComponent.widgetNumber}"]`, ' > [data-sc-number-pair]')} {
      flex:0 1 ${NUMERIC_PAIR_WIDTH}; max-width:${NUMERIC_PAIR_WIDTH};
    }
    /* Let the caption keep its intrinsic width. Only the track consumes spare space. */
    ${CARD_FIELD_SCOPE} [data-sc-style-layout] > [data-sc-style-caption]:has(~ [data-sc-number-pair] > [data-sc-number-slider]:not(sc-gimp-scale)) {
      flex:1 0 max-content; max-width:calc(100% - var(${FIELD_SOCKET_INSET},0px) - ${SPINNER_WIDTH} - 6px);
    }
    ${CARD_FIELD_SCOPE} [data-sc-style-layout] > [data-sc-number-pair]:has(> [data-sc-number-slider]:not(sc-gimp-scale)) {
      container:sc-number-pair / inline-size; min-width:${SPINNER_WIDTH}; justify-content:flex-end;
    }
  `;
    if (document.defaultView?.CSS?.supports('container-type: inline-size')) {
        style.textContent += `
      @container sc-number-pair (width < ${numericSliderCutoff('20px')}) {
        [data-sc-number-pair] > :is(fluent-slider,sc-spectrum-slider)[data-sc-number-slider] { display:none; }
      }
      @container sc-number-pair (width < ${numericSliderCutoff('2 * 22px')}) {
        [data-sc-number-pair] > sc-gimp-slider[data-sc-number-slider] { display:none; }
      }
      /* Account for the pair gap, leading margin and thumb outside the painted track. */
      @container sc-number-pair (width < ${numericSliderCutoff('0px', `10px + 10px + ${PHOTO_PRO_THUMB_WIDTH}`)}) {
        [data-sc-number-pair] > input[data-sc-number-slider] { display:none; }
      }
    `;
    }
    document.head.append(style);
}
