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
/** Bridge one accepted accent palette into every SugarCubes-owned rendering surface. */
import { comfyToggleSwitch } from '../../core/ComfyToggleSwitch.js';
import { COMFY_CHECKED_BOX, comfyControlClass } from '../../core/ComfyControlClasses.js';
import { COMFY_GRAPH_CONTAINER } from '../../core/ComfyGraphContainer.js';
import { comfyStyleProperty } from '../../core/ComfyStyleProperties.js';
import { createAccentPalette } from './AccentPalette.js';
import { fluentAccentColorTokens } from './FluentThemeRuntime.js';
import {
  SEARCH_CURRENT_HIGHLIGHT,
  SEARCH_MATCH_HIGHLIGHT,
} from '../../search/presentation/SearchHighlightRanges.js';

const scopes = `:is(${COMFY_GRAPH_CONTAINER.byId}, [data-sc-style-theme-root], [data-sc-style-surface], [data-sc-style-popup], [data-sc-floating-surface], [data-sc-modal-appearance], [data-sc-model-appearance], [id^="SugarCubes."], .sugarcubes-cube-face, .sugarcubes-workflow-masonry, .sc-cube-stack-host, .sc-overrides-toolbar, .sugarcubes-settings-row)`;

/** Bridge the accepted accent into scoped provider tokens without overwriting unrelated host themes. */
export function accentThemeCss(color: string, dark: boolean): string {
  const tokens = fluentAccentColorTokens(color, dark);
  const declarations = Object.entries(tokens)
    .map(([name, value]) => `--${name}:${value} !important;`)
    .join('');
  const p = createAccentPalette(color, dark);
  return `:root {
    --sc-accent-color:${p.indicator};
    --sc-accent-indicator:${p.indicator};
    --sc-accent-foreground:${p.foreground};
    --sc-accent-hover:${p.button.hover};
    --sc-accent-pressed:${p.button.pressed};
    --sc-accent-foreground-pressed:${p.pressedForeground};
    --sc-accent-checkbox-hover:${p.checkbox.hover};
    --sc-accent-checkbox-pressed:${p.checkbox.pressed};
    --sc-accent-toggle-hover:${p.toggle.hover};
    --sc-accent-toggle-pressed:${p.toggle.pressed};
    --sc-accent-selection:${p.selection};
    --sc-accent-link-pressed:${p.link.pressed};
  }
  ${scopes}, ${scopes} [data-fluent-theme], [data-sc-theme] {
    ${declarations}
    --sc-brand-fill:var(--sc-accent-color) !important;
    --sc-brand-fill-hover:var(--sc-accent-hover) !important;
    --sc-brand-fill-pressed:var(--sc-accent-pressed) !important;
    --sc-brand-text:var(--sc-accent-indicator) !important;
    --sc-brand-border:var(--sc-accent-indicator) !important;
    --sc-brand-indicator:var(--sc-accent-indicator) !important;
    --sc-brand-indicator-hover:var(--sc-accent-indicator) !important;
    --sc-focus-ring:var(--sc-accent-indicator) !important;
    --spectrum-focus-indicator-color:var(--sc-accent-indicator) !important;
    --sc-text-on-accent:var(--sc-accent-foreground) !important;
    --spectrum-accent-color-700:var(--sc-accent-indicator) !important;
    --spectrum-accent-color-800:var(--sc-accent-indicator) !important;
    --spectrum-accent-color-900:var(--sc-accent-color) !important;
    --spectrum-accent-color-1000:var(--sc-accent-hover) !important;
    --spectrum-accent-color-1100:var(--sc-accent-pressed) !important;
    ${comfyStyleProperty.primaryColor}:var(--sc-accent-color) !important;
    ${comfyStyleProperty.primePrimaryColor}:var(--sc-accent-color) !important;
    ${comfyStyleProperty.primePrimaryHoverColor}:var(--sc-accent-hover) !important;
    ${comfyStyleProperty.primePrimaryActiveColor}:var(--sc-accent-pressed) !important;
    ${comfyStyleProperty.primePrimaryContrastColor}:var(--sc-accent-foreground) !important;
    ${comfyStyleProperty.primaryBackground}:var(--sc-accent-color) !important;
    ${comfyStyleProperty.successorPrimary}:var(--sc-accent-color) !important;
    ${comfyStyleProperty.primaryBackgroundHover}:var(--sc-accent-hover) !important;
    ${comfyStyleProperty.primaryForeground}:var(--sc-accent-foreground) !important;
    ${comfyStyleProperty.primeToggleswitchCheckedBackground}:var(--sc-accent-indicator) !important;
    ${comfyStyleProperty.primeToggleswitchCheckedHoverBackground}:var(--sc-accent-toggle-hover) !important;
    ${comfyStyleProperty.primeCheckboxCheckedBackground}:var(--sc-accent-indicator) !important;
    ${comfyStyleProperty.primeCheckboxCheckedBorderColor}:var(--sc-accent-indicator) !important;
    ${comfyStyleProperty.primeCheckboxCheckedHoverBackground}:var(--sc-accent-checkbox-hover) !important;
    ${comfyStyleProperty.primeCheckboxCheckedHoverBorderColor}:var(--sc-accent-checkbox-hover) !important;
    ${comfyStyleProperty.primeCheckboxIconCheckedColor}:${p.foreground} !important;
    ${comfyStyleProperty.primeRadiobuttonCheckedBackground}:var(--sc-accent-indicator) !important;
    ${comfyStyleProperty.primeRadiobuttonCheckedBorderColor}:var(--sc-accent-indicator) !important;
    ${comfyStyleProperty.primeSliderRangeBackground}:var(--sc-accent-indicator) !important;
    ${comfyStyleProperty.primeButtonPrimaryColor}:var(--sc-accent-foreground) !important;
    ${comfyStyleProperty.primeButtonPrimaryBackground}:var(--sc-accent-color) !important;
    ${comfyStyleProperty.primeButtonPrimaryHoverBackground}:var(--sc-accent-hover) !important;
    ${comfyStyleProperty.primeButtonPrimaryHoverColor}:var(--sc-accent-foreground) !important;
    ${comfyStyleProperty.primeButtonPrimaryActiveBackground}:var(--sc-accent-pressed) !important;
    ${comfyStyleProperty.primeButtonPrimaryActiveColor}:var(--sc-accent-foreground-pressed) !important;
    ${comfyStyleProperty.primeButtonPrimaryBorderColor}:${p.buttonBorder} !important;
    ${comfyStyleProperty.primeButtonPrimaryHoverBorderColor}:${p.buttonHoverBorder} !important;
    ${comfyStyleProperty.primeButtonPrimaryActiveBorderColor}:var(--sc-accent-pressed) !important;
    ${comfyStyleProperty.primeInputtextFocusBorderColor}:var(--sc-accent-indicator) !important;
    ${comfyStyleProperty.primeSelectFocusBorderColor}:var(--sc-accent-indicator) !important;
    ${comfyStyleProperty.componentNodeWidgetBackgroundHighlighted}:var(--sc-accent-indicator) !important;
    ${comfyStyleProperty.componentNodeWidgetAdvanced}:var(--sc-accent-indicator) !important;
    ${comfyStyleProperty.nodeComponentOutline}:var(--sc-accent-indicator) !important;
  }
  ${scopes} fluent-slider {
    --colorCompoundBrandBackgroundHover:var(--sc-accent-indicator) !important;
    --colorCompoundBrandBackgroundPressed:var(--sc-accent-indicator) !important;
  }
  ${scopes} fluent-checkbox { --colorNeutralForegroundInverted:var(--sc-accent-foreground) !important; }
  ${scopes} fluent-button[appearance="primary"]:not([disabled]) {
    border-color:${p.buttonBorder}; border-bottom-color:${p.buttonBottomBorder};
  }
  ${scopes} fluent-button[appearance="primary"]:not([disabled]):hover {
    border-color:${p.buttonHoverBorder}; border-bottom-color:${p.buttonBottomBorder};
  }
  ${scopes} fluent-button[appearance="primary"]:not([disabled]):active {
    border-color:var(--sc-accent-pressed); color:var(--sc-accent-foreground-pressed);
  }
  ${scopes} sp-checkbox {
    --mod-checkbox-emphasized-color-default:var(--sc-accent-indicator);
    --mod-checkbox-emphasized-color-hover:var(--sc-accent-checkbox-hover);
    --mod-checkbox-emphasized-color-down:var(--sc-accent-checkbox-pressed);
    --mod-checkbox-emphasized-color-focus:var(--sc-accent-indicator);
    --mod-checkbox-checkmark-color:var(--sc-accent-foreground);
  }
  ${scopes} sp-switch {
    --spectrum-accent-color-1000:var(--sc-accent-toggle-hover) !important;
    --spectrum-switch-background-color-emphasized-selected-down:var(--sc-accent-toggle-pressed);
    --mod-switch-handle-background-color-selected-default:var(--sc-accent-foreground);
    --mod-switch-handle-background-color-selected-hover:var(--sc-accent-foreground);
    --mod-switch-handle-background-color-selected-down:var(--sc-accent-foreground);
    --mod-switch-handle-background-color-selected-focus:var(--sc-accent-foreground);
  }
  ${scopes} sp-slider {
    --mod-slider-track-fill-color:var(--sc-accent-indicator);
    --mod-slider-handle-border-color:var(--sc-accent-indicator);
    --mod-slider-handle-border-color-hover:var(--sc-accent-indicator);
    --mod-slider-handle-border-color-down:var(--sc-accent-indicator);
    --mod-slider-handle-border-color-key-focus:var(--sc-accent-indicator);
  }
  ${scopes} [data-variant="primary"] { color:var(--sc-accent-foreground); }
  ${scopes} [data-variant="primary"]:active { color:var(--sc-accent-foreground-pressed); }
  /* One selection look, reaching a provider text field's input through its control part. The
     finder's current match is drawn by the same declarations, so it is a selection to the eye;
     its other matches take the selection colour at part strength. */
  ${scopes} { ${dark ? '--sc-selection-ink:black;' : ''}
    --sc-search-match-fill:color-mix(in srgb,var(--sc-accent-selection) 40%,transparent); }
  ${scopes} ::selection, ${scopes} ::part(control)::selection,
  ${scopes} ::highlight(${SEARCH_CURRENT_HIGHLIGHT}), ${scopes} [data-sc-search="current"] {
    background:var(--sc-accent-selection); ${dark ? 'color:black;' : ''} }
  ${scopes} ::highlight(${SEARCH_MATCH_HIGHLIGHT}), ${scopes} [data-sc-search="match"] {
    background-color:var(--sc-search-match-fill); }
  ${scopes} .p-checkbox-checked:not(.${comfyControlClass.disabled}):active .p-checkbox-box {
    background:var(--sc-accent-checkbox-pressed); border-color:var(--sc-accent-checkbox-pressed);
  }
  ${scopes} ${COMFY_CHECKED_BOX}:not(:disabled) {
    background:var(--sc-accent-indicator); border-color:var(--sc-accent-indicator); }
  ${scopes} ${COMFY_CHECKED_BOX}:not(:disabled):hover {
    background:var(--sc-accent-checkbox-hover); border-color:var(--sc-accent-checkbox-hover); }
  ${scopes} ${COMFY_CHECKED_BOX}:not(:disabled):active {
    background:var(--sc-accent-checkbox-pressed); border-color:var(--sc-accent-checkbox-pressed);
  }
  ${scopes} .${comfyToggleSwitch.checked}:not(.${comfyControlClass.disabled}):active .${comfyToggleSwitch.slider} { background:var(--sc-accent-toggle-pressed); }
  .sugarcubes-settings-row input[type="checkbox"] { accent-color:var(--sc-accent-color); }`;
}
