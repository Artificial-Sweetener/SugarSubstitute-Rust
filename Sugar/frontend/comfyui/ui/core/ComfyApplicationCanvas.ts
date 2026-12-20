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
/** Resolve the native editor canvas, retaining the older root graph location. */
import type { ComfyViewportCanvas } from './ComfyCanvasTransform.js';
import { isRecord, type UnknownRecord } from '../types/common.js';
import type { ComfyApplication, ComfyCanvas, ComfyGraph } from '../types/graph.js';

/** Canvas locations exposed by the application across supported editor versions. */
export interface ComfyApplicationCanvasHost {
  readonly canvas?: ComfyCanvas | null;
  readonly graph?: ComfyGraph | null;
}

/** Read only the root graph candidate, allowing viewport pickers to evaluate their remaining candidates. */
function comfyRootGraphCanvas(
  app: ComfyApplicationCanvasHost | null | undefined,
): ComfyCanvas | undefined {
  return app?.graph?.canvas;
}

/** Prefer the installed application canvas and consult its root graph only when needed. */
export function currentComfyApplicationCanvas(
  app: ComfyApplicationCanvasHost | null | undefined,
): ComfyCanvas | null {
  return app?.canvas ?? comfyRootGraphCanvas(app) ?? null;
}

/** Keep the current canvas read separate from any root fallback or record check. */
export function storedComfyApplicationCanvas<Canvas>(app: { canvas: Canvas }): Canvas;
/** Read the canvas of an application record whose shape is not yet validated. */
export function storedComfyApplicationCanvas(app: UnknownRecord): unknown;
/** Read the property once so a later host replacement is visible to the next call. */
export function storedComfyApplicationCanvas(app: UnknownRecord): unknown {
  return app.canvas;
}

/** Probe before the caller's next read, which can observe a replacement canvas. */
export function hasComfyApplicationCanvasRecord(
  app: UnknownRecord,
): app is UnknownRecord & { canvas: UnknownRecord } {
  return isRecord(app.canvas);
}

/** Use the current canvas after validation, or create the feature's missing value on demand. */
export function checkedComfyApplicationCanvasOr<Missing>(
  app: unknown,
  missing: () => Missing,
): UnknownRecord | Missing {
  return isRecord(app) && hasComfyApplicationCanvasRecord(app)
    ? storedComfyApplicationCanvas(app)
    : missing();
}

export interface ComfyViewportSource {
  getApp?(): ComfyApplicationCanvasHost | null;
  getWindow?(): Window | null;
  getCanvas?(): ComfyCanvas | null;
}

/** Read every candidate in host order before choosing the first object for backdrop navigation. */
export function resolveComfyViewportCanvas(
  adapter: ComfyViewportSource | null,
): ComfyViewportCanvas | null {
  const windowRef = adapter?.getWindow?.() || (typeof window !== 'undefined' ? window : null);
  const windowApp = isRecord(windowRef?.app) ? (windowRef.app as ComfyApplication) : null;
  const app = adapter?.getApp?.() || windowApp;
  const windowCanvasHost = isRecord(windowRef?.LGraphCanvas) ? windowRef.LGraphCanvas : {};
  const globalRecord: UnknownRecord = isRecord(globalThis) ? globalThis : {};
  const globalCanvasHost = isRecord(globalRecord.LGraphCanvas) ? globalRecord.LGraphCanvas : {};
  const candidates = [
    adapter?.getCanvas?.(),
    app?.canvas,
    comfyRootGraphCanvas(app),
    windowCanvasHost.active_canvas,
    globalCanvasHost.active_canvas,
  ];
  return (
    candidates.find((candidate): candidate is ComfyViewportCanvas => isRecord(candidate)) ?? null
  );
}

/** Read just the application's editor canvas, preserving an absent canvas during setup. */
export function optionalComfyApplicationCanvas(
  app: ComfyApplication | null | undefined,
): ComfyCanvas | undefined {
  return app?.canvas;
}
