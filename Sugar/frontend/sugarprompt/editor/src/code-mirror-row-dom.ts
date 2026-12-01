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
/** CodeMirror's rendered document lines and zero-width caret spacers in the projected prompt. */
export const codeMirrorLineSelector = '.cm-line';
const widgetBufferClass = 'cm-widgetBuffer';
/** CodeMirror's zero-width caret spacer beside an inline widget. */
export const codeMirrorWidgetBufferSelector = `.${widgetBufferClass}` as const;

/** Pinned native widget buffers carry zero paint and replaced-inline layout, never host media. */
export function isEmptyCodeMirrorWidgetBuffer(element: HTMLElement): boolean {
  const image = element as HTMLImageElement;
  return (
    element.localName === 'img' &&
    element.className === widgetBufferClass &&
    element.getAttribute('src') === null &&
    element.getAttribute('srcset') === null &&
    image.complete &&
    image.naturalWidth === 0 &&
    image.naturalHeight === 0 &&
    image.width === 0
  );
}
