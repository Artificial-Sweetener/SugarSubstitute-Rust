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
/** Style the Cube editor's metadata panel: its title bar, fields and save action. */
import { comfyPaletteLandmark } from '../core/ComfyPaletteLandmarks.js';
import { comfyControlClass } from '../core/ComfyControlClasses.js';
import { comfyStyleProperty } from '../core/ComfyStyleProperties.js';
import { COMFY_PRIME_ICON } from './ComfyPrimeIcons.js';

/**
 * The metadata panel's rules, part of the one Cube surface stylesheet. A Comfy without PrimeVue has
 * none of its colors; the values beside those names are PrimeVue's own.
 */
export function cubeEditorMetadataCss(): string {
  return `
    .sugarcubes-cube-editor-metadata {
      box-sizing: border-box;
      position: fixed;
      top: var(--sugarcubes-cube-editor-metadata-top, 7.5rem);
      left: var(--sugarcubes-cube-editor-metadata-left, 1rem);
      z-index: 1000;
      width: min(
        21rem,
        calc(100vw - var(--sugarcubes-cube-editor-metadata-left, 1rem) - 1rem)
      );
      overflow: auto;
      border: 1px solid var(${comfyStyleProperty.borderColor}, color-mix(in srgb, var(${comfyStyleProperty.foregroundColor}, #ddd) 20%, transparent));
      border-radius: var(${comfyStyleProperty.primeBorderRadiusMd}, 0.5rem);
      background: var(${comfyStyleProperty.menuBackground}, var(${comfyStyleProperty.primeContentBackground}, #171b20));
      box-shadow: var(${comfyStyleProperty.shadowLg}, 0 2px 12px rgb(0 0 0 / 28%));
      color: var(${comfyStyleProperty.foregroundColor}, var(${comfyStyleProperty.primeTextColor}, #ddd));
      line-height: normal;
      pointer-events: auto;
    }
    ${comfyPaletteLandmark.darkSelector} .sugarcubes-cube-editor-metadata {
      box-shadow: var(${comfyStyleProperty.shadowXl}, var(${comfyStyleProperty.shadowLg}, 0 4px 20px rgb(0 0 0 / 45%)));
    }
    .sugarcubes-cube-editor-metadata__titlebar {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      min-height: 2.25rem;
      padding: 0 0.5rem 0 0.75rem;
      border-bottom: 1px solid var(${comfyStyleProperty.borderColor}, color-mix(in srgb, var(${comfyStyleProperty.foregroundColor}, #ddd) 15%, transparent));
      background: var(${comfyStyleProperty.menuBackground}, var(${comfyStyleProperty.primeContentBackground}, #171b20));
    }
    .sugarcubes-cube-editor-metadata.is-collapsed .sugarcubes-cube-editor-metadata__titlebar {
      border-bottom: 0;
    }
    .sugarcubes-cube-editor-metadata__titlebar strong {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      font-size: 0.875rem;
    }
    .sugarcubes-cube-editor-metadata__save,
    .sugarcubes-cube-editor-metadata__collapse {
      flex: 0 0 auto;
      border: 0;
      border-radius: var(${comfyStyleProperty.primeBorderRadiusSm}, 0.25rem);
      background: transparent;
      color: inherit;
      display: inline-grid;
      place-items: center;
      width: 2rem;
      height: 2rem;
      padding: 0;
      cursor: pointer;
      font: inherit;
      font-size: 0.75rem;
    }
    .sugarcubes-cube-editor-metadata__save {
      margin-left: auto;
      background: var(${comfyStyleProperty.primePrimaryColor}, light-dark(#3b82f6, #60a5fa));
      color: var(${comfyStyleProperty.primePrimaryContrastColor}, light-dark(#fff, #18181b));
    }
    .sugarcubes-cube-editor-metadata__save:disabled {
      cursor: default;
      opacity: 0.55;
    }
    .sugarcubes-cube-editor-metadata__collapse:hover,
    .sugarcubes-cube-editor-metadata__collapse:focus-visible {
      background: var(${comfyStyleProperty.primeContentHoverBackground}, rgb(255 255 255 / 10%));
    }
    .sugarcubes-cube-editor-metadata__save ${COMFY_PRIME_ICON},
    .sugarcubes-cube-editor-metadata__collapse ${COMFY_PRIME_ICON} {
      font-size: 0.875rem;
      line-height: 1;
    }
    .sugarcubes-cube-editor-metadata__body {
      display: grid;
      gap: 0.625rem;
      padding: 0.75rem;
    }
    .sugarcubes-cube-editor-metadata__field {
      display: grid;
      gap: 0.25rem;
      min-width: 0;
      color: var(${comfyStyleProperty.foregroundColor}, var(${comfyStyleProperty.primeTextColor}, #ddd));
      font-size: 0.8125rem;
    }
    .sugarcubes-cube-editor-metadata__field > span {
      color: var(${comfyStyleProperty.primeTextMutedColor}, light-dark(#64748b, #a1a1aa));
      font-size: 0.75rem;
    }
    .sugarcubes-cube-editor-metadata__field > strong {
      overflow-wrap: anywhere;
      font-weight: 500;
    }
    .sugarcubes-cube-editor-metadata__field .${comfyControlClass.input} {
      box-sizing: border-box;
      width: 100%;
      border: 1px solid var(${comfyStyleProperty.primeInputtextBorderColor}, var(${comfyStyleProperty.borderColor}, #444));
      border-radius: var(${comfyStyleProperty.primeBorderRadiusSm}, 0.25rem);
      background: var(${comfyStyleProperty.primeInputtextBackground}, var(${comfyStyleProperty.menuBackground}, #171b20));
      color: var(${comfyStyleProperty.primeInputtextColor}, var(${comfyStyleProperty.foregroundColor}, #ddd));
      padding: 0.4rem 0.5rem;
      font: inherit;
    }
    .sugarcubes-cube-editor-metadata__target-model,
    .sugarcubes-cube-editor-metadata__model-support {
      display: grid;
      gap: 0.375rem;
      min-width: 0;
    }
    .sugarcubes-cube-editor-metadata .sugarcubes-comfy-settings-select-host,
    .sugarcubes-cube-editor-metadata .sugarcubes-comfy-settings-autocomplete-host {
      min-width: 0;
    }
    .sugarcubes-cube-editor-metadata__target-model-combo {
      min-width: 0;
    }
    .sugarcubes-cube-editor-metadata__field textarea.${comfyControlClass.input} {
      resize: vertical;
    }
    .sugarcubes-cube-editor-metadata__error {
      margin: 0;
      border-left: 0.2rem solid var(${comfyStyleProperty.primeRed400}, #f87171);
      color: var(${comfyStyleProperty.primeRed300}, #fca5a5);
      font-size: 0.75rem;
      line-height: 1.35;
      overflow-wrap: anywhere;
      padding-left: 0.5rem;
    }
  `;
}
