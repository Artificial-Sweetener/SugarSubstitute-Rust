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
/** Own the live LiteGraph canvas transform and its historical read and update forms. */
import type { ComfyCanvas, ComfyPanZoom, ComfyTransformHost } from '../types/graph.js';
import { isRecord, type UnknownRecord, type Vec2 } from '../types/common.js';

type CanvasPointConverter = Pick<ComfyCanvas, 'convertCanvasToOffset'>;

/** Missing or short native coordinates allow a transform fallback. A malformed pair rejects a hit. */
function nativeOffset(value: unknown): Vec2 | null | undefined {
  if (!Array.isArray(value) || value.length < 2) return undefined;
  const point: Vec2 = [Number(value[0]), Number(value[1])];
  return point.every(Number.isFinite) ? point : null;
}

/** Cube drops and overlay chrome recheck the live method, then prepare the point for that call. */
export function checkedComfyCanvasOffset(
  canvas: CanvasPointConverter,
  point: () => Vec2,
): Vec2 | null {
  if (typeof canvas.convertCanvasToOffset !== 'function') return null;
  return nativeOffset(canvas.convertCanvasToOffset(point())) ?? null;
}

/** Embedded canvas hits use a single optional native call, preserving an invalid pair as null. */
export function optionalComfyCanvasOffset(
  canvas: CanvasPointConverter,
  point: Vec2,
): Vec2 | null | undefined {
  return nativeOffset(canvas.convertCanvasToOffset?.(point));
}

/** Read the current transform from a required renderer without caching its getter. */
export function comfyCanvasTransform<T>(canvas: ComfyTransformHost<T>): T | undefined {
  return canvas.ds;
}

/** A missing optional canvas has no transform. */
export function attachedCanvasTransform<T>(
  canvas: ComfyTransformHost<T> | null | undefined,
): T | undefined;
/** Read an untyped transform for callers that validate the host layout themselves. */
export function attachedCanvasTransform(canvas: UnknownRecord | null | undefined): unknown;
/** Read the optional native property once on the supplied canvas. */
export function attachedCanvasTransform(
  canvas: ComfyTransformHost<unknown> | UnknownRecord | null | undefined,
): unknown {
  return canvas?.ds;
}

/** These dynamic hosts test the first getter value and use the second on the original canvas. */
export function checkedCanvasTransform(
  canvas: UnknownRecord | null | undefined,
): UnknownRecord | null {
  return isRecord(canvas?.ds) ? canvas.ds : null;
}

/** Drag and hit-test math use native number conversion with a neutral zoom for falsy values. */
export function comfyCanvasZoom(transform: ComfyPanZoom | null | undefined): number {
  return Number(transform?.scale) || 1;
}

/** The drop-origin fallback accepts ordinary arrays and rereads a successful native getter. */
export function comfyDropOffset(canvas: ComfyTransformHost<ComfyPanZoom<number[]>>): number[] {
  return Array.isArray(canvas.ds?.offset) ? canvas.ds.offset : [0, 0];
}

/** Normalize for native card drawing and restore a previously present scale on the live renderer. */
export function applyComfyRendererScale(
  canvas: ComfyTransformHost,
  options: { normalizeRendererScale?: boolean },
  scale: number | undefined,
): void {
  if (canvas.ds && scale !== undefined && options.normalizeRendererScale === true)
    canvas.ds.scale = scale;
}

/** Active desktop adoption merges the saved view into the current native transform object. */
export function adoptComfyCanvasView(
  canvas: UnknownRecord,
  view: { scale: number; offset: number[] },
): void {
  if (isRecord(canvas.ds)) Object.assign(canvas.ds, view);
}

interface DragScale {
  scale?: unknown;
  offset?: number[];
  changeScale?(scale: number, center: [number, number], roundToScaleOne: boolean): void;
}

export interface ComfyViewportCanvas extends ComfyCanvas, ComfyTransformHost<DragScale> {
  zoom_speed?: unknown;
}

/** Forward backdrop wheel zoom to the current native transform at the event's client coordinates. */
export function zoomComfyViewport(
  canvas: ComfyViewportCanvas | null,
  event: {
    readonly clientX?: number;
    readonly clientY?: number;
    readonly deltaY?: number;
  },
): boolean {
  const ds = attachedCanvasTransform(canvas);
  if (!ds || typeof ds.changeScale !== 'function' || !Number.isFinite(Number(ds.scale))) {
    return false;
  }
  const zoomSpeed = Number(canvas?.zoom_speed) || 1.1;
  const nextScale =
    Number(event.deltaY) < 0 ? Number(ds.scale) * zoomSpeed : Number(ds.scale) / zoomSpeed;
  ds.changeScale(nextScale, [Number(event.clientX) || 0, Number(event.clientY) || 0], false);
  return true;
}

/** Pan the historical mutable offset pair. Typed offset storage skips this operation. */
export function panComfyViewport(
  canvas: ComfyViewportCanvas | null,
  dx: number,
  dy: number,
): boolean {
  const ds = attachedCanvasTransform(canvas);
  if (
    !ds ||
    !Array.isArray(ds.offset) ||
    ds.offset.length < 2 ||
    !Number.isFinite(Number(ds.scale)) ||
    Number(ds.scale) === 0
  ) {
    return false;
  }
  ds.offset[0] = (ds.offset[0] ?? 0) + dx / Number(ds.scale);
  ds.offset[1] = (ds.offset[1] ?? 0) + dy / Number(ds.scale);
  return true;
}
