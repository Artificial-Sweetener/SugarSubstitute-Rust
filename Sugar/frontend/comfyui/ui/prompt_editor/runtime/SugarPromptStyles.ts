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
/** Style prompt decorations while shared provider controls own field presentation. */
import { COMFY_NODE_WIDGET, COMFY_CARD_FIELDS } from '../../core/ComfyNodeCardLandmarks.js';
import { promptLineGutterCss } from './PromptDocumentMode.js';
const installed = new WeakSet<Document>();
const RESIZABLE_ROW = 'data-sc-prompt-resizable';

/** Move the native handle suppression with the editor and release the previous row. */
export function markPromptResizeRow(
  previous: Element | null,
  editor: HTMLElement | null,
): Element | null {
  const row = editor?.closest(COMFY_CARD_FIELDS.row) ?? null;
  if (row !== previous) {
    previous?.removeAttribute(RESIZABLE_ROW);
    row?.setAttribute(RESIZABLE_ROW, '');
  }
  return row;
}

/** Install editor-only decoration rules without recreating input chrome. */
export function installSugarPromptStyles(document: Document): void {
  if (installed.has(document)) return;
  const style = document.createElement('style');
  style.dataset.scPromptStyles = '';
  style.textContent = `
${COMFY_NODE_WIDGET} * > label:is(.sc-cube-prompt-editor ~ *, :has(~ .sc-cube-prompt-editor)) {
  display: none;
}
/* Comfy assigns a graph widget height inline. Projected cards size to their mounted editor. */
[data-cube-face-native="nodes-2"] ${COMFY_NODE_WIDGET}:has(.sc-cube-prompt-editor) {
  height: auto !important;
}
[data-cube-face-native="nodes-2"] [${RESIZABLE_ROW}] > ${COMFY_CARD_FIELDS.regionHandle} {
  display:none !important;
}
.sc-prompt-resize {
  position:absolute; z-index:1; inset:auto 12px 0; height:6px; cursor:row-resize;
  touch-action:none; user-select:none; display:grid; place-items:center;
}
.sc-prompt-resize::before {
  content:""; width:32px; height:2px; border-radius:2px; background:currentColor; opacity:0;
}
.sc-prompt-resize:is(:hover,:active,:focus-visible)::before { opacity:.8; }
.sc-prompt-resize:focus-visible { outline:2px solid var(--sc-focus-ring,currentColor); outline-offset:-2px; }
.sugarprompt-editor {
  min-height: 0;
  position: relative;
  box-sizing: border-box;
  --sugarprompt-selection-background: var(--sc-accent-selection, Highlight);
}
/* PromptFieldSize sets the field height synchronously. Even Comfy's reduced transition
   duration can leave Firefox displaying the previous height for one paint. */
.sugarprompt-editor:not(.sc-prompt-document) { transition-property:none; }
.sugarprompt-editor .cm-scroller { overflow-x: hidden; }
.sugarprompt-editor .cm-editor.cm-focused { outline: none; }
.sugarprompt-editor .cm-content:focus { outline: none; }
.sugarprompt-editor .cm-content {
  padding:var(--sc-editor-content-padding);
  padding-left:calc(var(--sc-editor-content-padding-left) + var(--sugarprompt-content-inset,0px));
}
.sugarprompt-editor :is(.cm-editor[data-reorder-preview="true"],.sp-reorder-preview) .sp-reorder-chip {
  outline:1px solid var(--sc-accent-indicator,var(--sc-brand-border,Highlight));
  background-color:color-mix(in srgb,var(--sc-accent-indicator,var(--sc-brand-border,Highlight)) 12%,transparent);
  border-radius:9px; box-decoration-break:clone; -webkit-box-decoration-break:clone;
}
.sugarprompt-editor :is(.cm-editor[data-reorder-preview="true"],.sp-reorder-preview) .sp-reorder-chip:is(:hover,.sp-reorder-chip-active) {
  background-color:color-mix(in srgb,var(--sc-accent-indicator,var(--sc-brand-border,Highlight)) 22%,transparent);
}
.sugarprompt-editor .sp-reorder-empty { border:none; outline:none; background:transparent; }
`;
  style.textContent += promptLineGutterCss;
  document.head.append(style);
  installed.add(document);
}
