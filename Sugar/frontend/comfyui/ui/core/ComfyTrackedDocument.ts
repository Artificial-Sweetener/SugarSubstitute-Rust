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
/** Read and update the graph documents held by Comfy's workflow change tracker. */
import type { UnknownRecord } from '../types/common.js';

interface TrackedDocument extends UnknownRecord {
  activeState?: unknown;
  initialState?: unknown;
  ds?: unknown;
}

/** Read the current graph from the required native tracker, preserving object identity. */
export function comfyTrackedGraph(tracker: TrackedDocument): unknown {
  return tracker.activeState;
}

/** Replace the graph object without modifying the original document used for dirty comparison. */
export function setComfyTrackedGraph(tracker: TrackedDocument, graph: unknown): void {
  tracker.activeState = graph;
}

/** Read the baseline used by Comfy's dirty comparison. */
export function comfyTrackedBaseline(tracker: TrackedDocument | null): unknown {
  return tracker?.initialState;
}

/** Set the saved baseline after restoring the tab's current document. */
export function setComfyTrackedBaseline(tracker: TrackedDocument, baseline: unknown): void {
  tracker.initialState = baseline;
}

/** Read the inactive tab's stored viewport without accessing the active canvas. */
export function comfyTrackedViewport(tracker: TrackedDocument | null): unknown {
  return tracker?.ds;
}

/** Restore an inactive tab's graph and its stored viewport in native assignment order. */
export function restoreInactiveComfyDocument(
  tracker: TrackedDocument,
  graph: unknown,
  view: unknown,
): void {
  setComfyTrackedGraph(tracker, graph);
  tracker.ds = view;
}
