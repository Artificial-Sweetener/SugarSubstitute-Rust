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
/** Capture and conditionally restore the graph's native workflow configure and serialize callbacks. */
import type { UnknownRecord } from '../types/common.js';

type WorkflowHook = (data: UnknownRecord) => void;

export interface ComfyGraphPersistenceHooks<T = WorkflowHook | null> {
  onConfigure?: T;
  onSerialize?: T;
}

export interface CapturedGraphHook<T> {
  readonly previous: T;
  install(callback: WorkflowHook): void;
  restoreIfCurrent(callback: WorkflowHook): void;
}

function capture<T>(
  graph: ComfyGraphPersistenceHooks<unknown>,
  name: keyof ComfyGraphPersistenceHooks,
  previous: T,
): CapturedGraphHook<T> {
  return {
    previous,
    install(callback) {
      graph[name] = callback;
    },
    restoreIfCurrent(callback) {
      if (graph[name] === callback) graph[name] = previous;
    },
  };
}

/** Older Cube configuration callbacks restore a missing host hook as null. */
export function captureCubeGraphConfigure(
  graph: ComfyGraphPersistenceHooks,
): CapturedGraphHook<WorkflowHook | null> {
  return capture(graph, 'onConfigure', graph.onConfigure ?? null);
}

/** Older Cube serialization callbacks restore a missing host hook as null. */
export function captureCubeGraphSerialize(
  graph: ComfyGraphPersistenceHooks,
): CapturedGraphHook<WorkflowHook | null> {
  return capture(graph, 'onSerialize', graph.onSerialize ?? null);
}

/** A projected Overrides card retains the exact raw value, including undefined and non-callables. */
export function captureOverrideGraphSerialize(graph: UnknownRecord): CapturedGraphHook<unknown> {
  return capture(graph, 'onSerialize', graph.onSerialize);
}
