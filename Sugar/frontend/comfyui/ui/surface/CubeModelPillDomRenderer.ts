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
/** Render compact, theme-aware Cube model titles with safe DOM construction. */

import type { CubeModelTitlePresentation } from '../cube/CubeModelTitlePresentation.js';
import { alignCubeTitleOptically } from './CubeTitleOpticalDomAlignment.js';
import {
  CUBE_MODEL_PILL_BACKGROUND,
  CUBE_MODEL_PILL_FOREGROUND,
} from './CubeModelPillAppearance.js';

const STYLE_ID = 'sugarcubes-model-pill-styles';

export interface CubeModelPillDomOptions {
  className?: string;
  punchoutColor?: string;
}

/** Create one accessible model/title composition without parsing dynamic markup. */
export function createCubeModelTitleElement(
  documentRef: Document,
  presentation: CubeModelTitlePresentation,
  options: CubeModelPillDomOptions = {},
): HTMLSpanElement {
  ensureCubeModelPillStyles(documentRef);
  const root = documentRef.createElement('span');
  root.className = ['sugarcubes-model-title', options.className ?? ''].filter(Boolean).join(' ');
  root.setAttribute('aria-label', presentation.accessibleText);
  if (options.punchoutColor) {
    root.style.setProperty('--sugarcubes-model-pill-punchout', options.punchoutColor);
  }
  if (presentation.usesModelPill) {
    root.append(createModelPill(documentRef, presentation.modelText));
  }
  root.append(createTextPart(documentRef, 'name', presentation.nameText));
  if (presentation.suffixText) {
    root.append(createTextPart(documentRef, 'suffix', presentation.suffixText));
  }
  alignCubeTitleOptically(root);
  return root;
}

/** Replace one owned title host only when its semantic presentation changed. */
export function presentCubeModelTitle(
  host: HTMLElement,
  presentation: CubeModelTitlePresentation,
  options: CubeModelPillDomOptions = {},
): boolean {
  const signature = JSON.stringify(presentation);
  if (host.dataset.sugarcubesModelTitleSignature === signature) return false;
  host.replaceChildren(createCubeModelTitleElement(host.ownerDocument, presentation, options));
  host.dataset.sugarcubesModelTitleSignature = signature;
  return true;
}

/** Create the literal model label inside its accent capsule. */
function createModelPill(documentRef: Document, modelText: string): HTMLSpanElement {
  const pill = documentRef.createElement('span');
  pill.className = 'sugarcubes-model-title__pill';
  pill.dataset.sugarcubesModelPill = '';
  pill.setAttribute('aria-hidden', 'true');
  const label = documentRef.createElement('span');
  label.className = 'sugarcubes-model-title__pill-label';
  label.textContent = modelText;
  pill.append(label);
  return pill;
}

/** Create one literal visible title fragment hidden behind the root accessible name. */
function createTextPart(
  documentRef: Document,
  kind: 'name' | 'suffix',
  text: string,
): HTMLSpanElement {
  const part = documentRef.createElement('span');
  part.className = `sugarcubes-model-title__${kind}`;
  part.setAttribute('aria-hidden', 'true');
  part.textContent = text;
  return part;
}

/** The class of a model pill drawn as a badge on an icon corner; its owner only places it. */
export const CUBE_MODEL_BADGE_CLASS = 'sugarcubes-model-badge';

/** Inject the one shared compact geometry and Comfy-token color contract. */
export function ensureCubeModelPillStyles(documentRef: Document): void {
  if (documentRef.getElementById(STYLE_ID)) return;
  const style = documentRef.createElement('style');
  style.id = STYLE_ID;
  // Each part's column takes the width its text needs. Only when the title has less room than all
  // of them need do the columns share it, and a part that needs less than its share stays whole.
  style.textContent = `
    .sugarcubes-model-title {
      display: inline-grid;
      grid-auto-flow: column;
      grid-auto-columns: minmax(0, max-content);
      align-items: center;
      min-width: 0;
      max-width: 100%;
      gap: 0.3em;
      vertical-align: middle;
      white-space: nowrap;
    }
    .sugarcubes-model-title__pill {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      box-sizing: border-box;
      min-width: 0;
      padding: 0.08em 0.38em;
      border-radius: 999px;
      background: ${CUBE_MODEL_PILL_BACKGROUND};
      font-size: 0.78em;
      font-weight: 700;
      line-height: 1;
      vertical-align: middle;
    }
    .sugarcubes-model-title__pill-label {
      overflow: hidden;
      color: ${CUBE_MODEL_PILL_FOREGROUND};
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .sugarcubes-model-title :is(.sugarcubes-model-title__pill-label,.sugarcubes-model-title__name,.sugarcubes-model-title__suffix) {
      transform:translateY(var(--sc-cap-line-offset,0px));
    }
    .sugarcubes-model-title__name,
    .sugarcubes-model-title__suffix {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    .sugarcubes-model-title__suffix {
      color: color-mix(in srgb, currentColor 82%, transparent);
    }
    .${CUBE_MODEL_BADGE_CLASS} {
      display: flex;
      align-items: center;
      justify-content: center;
      box-sizing: border-box;
      height: 10px;
      min-width: 10px;
      padding: 0 2px;
      border-radius: 5px;
      white-space: nowrap;
      pointer-events: none;
      background: ${CUBE_MODEL_PILL_BACKGROUND};
      color: ${CUBE_MODEL_PILL_FOREGROUND};
      font: 600 8px/10px var(--sc-font-family, "Segoe UI Variable", "Segoe UI", sans-serif);
    }
  `;
  (documentRef.head ?? documentRef.documentElement).append(style);
}
