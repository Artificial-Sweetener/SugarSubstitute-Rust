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
/** Access the DOM drawing element attached to a LiteGraph canvas. */
export interface ComfyDrawingSurface<Element = HTMLCanvasElement> {
  canvas: Element;
}

/** Read the drawing element currently attached to a native graph canvas. */
export function comfyDrawingElement<Element>(canvas: ComfyDrawingSurface<Element>): Element;
/** An initializing or detached graph canvas can have no drawing element yet. */
export function comfyDrawingElement<Element>(
  canvas: Partial<ComfyDrawingSurface<Element>> | null | undefined,
): Element | undefined;
/** Resolve the native getter on each use so canvas handoff and teardown see the current element. */
export function comfyDrawingElement(
  canvas: Partial<ComfyDrawingSurface<unknown>> | null | undefined,
): unknown {
  return canvas?.canvas;
}
