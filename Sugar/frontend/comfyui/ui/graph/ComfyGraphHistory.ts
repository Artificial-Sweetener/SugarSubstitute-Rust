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
/**
 * Invoke the installed graph's history hooks with the lookup and failure semantics of each host protocol.
 */
import type { UnknownRecord } from '../types/common.js';
import type { ComfyGraph } from '../types/graph.js';
import { captureComfyHistoryMethod } from './ComfyHistoryMethod.js';

/** Begin a native edit when the graph advertises an optional begin hook. */
export function beginComfyGraphChange(graph: ComfyGraph | null | undefined): void {
  graph?.beforeChange?.();
}

/** Finish a native edit against the graph and hook current at the call site. */
export function finishComfyGraphChange(graph: ComfyGraph | null | undefined): void {
  graph?.afterChange?.();
}

/** Announce a Cube mutation using the hook read at notification time. */
export function announceComfyGraphChange(graph: UnknownRecord): void {
  const after = graph.afterChange;
  if (typeof after === 'function') after.call(graph);
}

/** Model and seed widgets validate the hook before resolving its callable and receiver again. */
export function notifyComfyGraphFieldChange(readGraph: () => UnknownRecord): void {
  if (typeof readGraph().afterChange === 'function') {
    const after = readGraph().afterChange as (this: UnknownRecord) => void;
    after.call(readGraph());
  }
}

/** Resolve both graph capabilities at setup, then dispatch to the current method on each original receiver. */
export function captureComfyGraphHistory(readGraph: () => UnknownRecord) {
  return {
    before: captureComfyHistoryMethod(readGraph(), 'beforeChange'),
    after: captureComfyHistoryMethod(readGraph(), 'afterChange'),
  };
}

/** Widget editors capture both methods before reading the field and finish every entered write. */
export function captureComfyGraphEdit(
  graph: UnknownRecord | null | undefined,
): (write: () => void) => void {
  const before = graph?.beforeChange;
  const after = graph?.afterChange;
  if (typeof before !== 'function' || typeof after !== 'function') return (write) => write();
  return (write) => {
    before.call(graph);
    try {
      write();
    } finally {
      after.call(graph);
    }
  };
}
