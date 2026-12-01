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
/** Read and write the graph coordinates LiteGraph adds to native browser events. */
interface AdjustedCanvasEvent extends Event {
  canvasX?: unknown;
  canvasY?: unknown;
}

/** Coerce both live coordinates in order and reject a point if either axis is nonfinite. */
export function comfyCanvasEventPoint(event: Event): readonly [number, number] | null {
  const adjusted = event as AdjustedCanvasEvent;
  const point: readonly [number, number] = [Number(adjusted.canvasX), Number(adjusted.canvasY)];
  return point.every(Number.isFinite) ? point : null;
}

/** Add the coordinates Comfy's CanvasPointerEvent consumers expect. */
export function writeComfyCanvasCoordinates(event: Event, x: number, y: number): void {
  Object.defineProperties(event, {
    canvasX: { configurable: true, value: x },
    canvasY: { configurable: true, value: y },
  });
}
