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
/** Style a Cube face's output preview: its divider, media grid and download action. */
import { comfyStyleProperty } from '../core/ComfyStyleProperties.js';

/** The preview rules, part of the one Cube surface stylesheet. */
export function cubeFacePreviewCss(): string {
  return `
    .sugarcubes-cube-face__preview {
      box-sizing: border-box;
      position: relative;
      align-self: stretch;
      flex: 0 0 auto;
      height: auto;
      min-height: 0;
      overflow: hidden;
      border-left: 1px solid color-mix(in srgb, currentColor 20%, transparent);
      --sugarcubes-cube-preview-edge-inset: 1.125rem;
    }
    .sugarcubes-cube-face__preview-divider {
      appearance: none;
      position: relative;
      z-index: 3;
      display: block;
      align-self: stretch;
      flex: 0 0 0.5rem;
      min-width: 0.5rem;
      margin: 0;
      padding: 0;
      border: 0;
      background: transparent;
      color: inherit;
      cursor: col-resize;
      touch-action: none;
    }
    .sugarcubes-cube-face__preview-divider[hidden] {
      display: none;
    }
    .sugarcubes-cube-face__preview-divider::after {
      content: '';
      position: absolute;
      top: 0;
      right: 0;
      bottom: 0;
      width: 1px;
      background: color-mix(in srgb, currentColor 20%, transparent);
      transition: background-color 120ms ease;
    }
    .sugarcubes-cube-face__preview-divider:hover::after,
    .sugarcubes-cube-face__preview-divider:focus-visible::after {
      background: color-mix(in srgb, currentColor 62%, transparent);
    }
    .sugarcubes-cube-face__content[data-preview-layout="stacked"] {
      gap: 0.75rem;
    }
    .sugarcubes-cube-face__content[data-preview-layout="stacked"]
      .sugarcubes-cube-face__preview {
      border-top: 1px solid color-mix(in srgb, currentColor 20%, transparent);
      border-left: 0;
      padding-top: 0.75rem;
      --sugarcubes-cube-preview-edge-inset: 0;
    }
    .sugarcubes-cube-face__preview-media {
      position: absolute;
      inset: 0 var(--sugarcubes-cube-preview-edge-inset);
      display: flex;
      flex-direction: column;
      gap: 0.75rem;
      height: 100%;
      min-height: 0;
      overflow: hidden;
    }
    .sugarcubes-cube-face__preview-outputs {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      align-items: stretch;
      gap: 0.75rem;
      min-width: 0;
      min-height: 0;
      height: 100%;
      overflow: hidden;
      flex: 1 1 0;
    }
    .sugarcubes-cube-face__preview-output {
      display: flex;
      flex-direction: column;
      gap: var(--sugarcubes-cube-preview-row-gap, 0.75rem);
      min-width: 0;
      min-height: 0;
      overflow: hidden;
    }
    .sugarcubes-cube-face__preview-output {
      height: 100%;
    }
    .sugarcubes-cube-face__preview-output + .sugarcubes-cube-face__preview-output {
      border-top: 1px solid color-mix(in srgb, currentColor 20%, transparent);
      padding-top: 0.75rem;
    }
    .sugarcubes-cube-face__preview-output-title {
      flex: 0 0 auto;
      min-width: 0;
    }
    .sugarcubes-cube-face__preview-output-title [data-cube-preview-output-label] {
      display: block;
      width: fit-content;
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .sugarcubes-cube-face__preview-items {
      display: grid;
      flex: 1 1 0;
      min-width: 0;
      min-height: 0;
      overflow: hidden;
    }
    .sugarcubes-cube-face__preview-output p {
      min-height: 0;
      margin: 0;
      overflow: hidden;
    }
    .sugarcubes-cube-face__preview-media figure {
      position: relative;
      display: flex;
      width: 100%;
      height: 100%;
      min-height: 0;
      overflow: hidden;
      margin: 0;
    }
    .sugarcubes-cube-face__preview-download {
      appearance: none;
      position: absolute;
      top: 0.5rem;
      right: 0.5rem;
      z-index: 2;
      display: inline-grid;
      place-items: center;
      width: 2rem;
      height: 2rem;
      padding: 0;
      border: 0;
      border-radius: 0.5rem;
      background: var(${comfyStyleProperty.foregroundColor}, #f2f2f2);
      box-shadow: 0 0.125rem 0.5rem rgb(0 0 0 / 35%);
      color: var(${comfyStyleProperty.backgroundColor}, #151515);
      cursor: pointer;
      opacity: 0;
      pointer-events: none;
      transition: opacity 120ms ease;
    }
    .sugarcubes-cube-face__preview-media figure:hover
      .sugarcubes-cube-face__preview-download,
    .sugarcubes-cube-face__preview-media figure:focus-within
      .sugarcubes-cube-face__preview-download {
      opacity: 1;
      pointer-events: auto;
    }
    .sugarcubes-cube-face__preview-media img {
      display: block;
      width: 100%;
      height: 100% !important;
      min-height: 0;
      max-height: 100% !important;
      object-fit: contain;
      object-position: center top;
      position: relative;
      z-index: 1;
      border-radius: 0;
    }
  `;
}
