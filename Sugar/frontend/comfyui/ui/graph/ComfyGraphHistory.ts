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
/** Record edits in Comfy's undo history, which the root graph of a workflow keeps for all its graphs. */
import type { UnknownRecord } from '../types/common.js';
import { captureComfyHistoryMethod } from './ComfyHistoryMethod.js';
import { comfyRootGraph } from './ComfyRootGraph.js';

/** Tell a graph's observers that it changed, without recording an undo step. */
export function announceComfyGraphChange(graph: UnknownRecord | null | undefined): void {
  const after = graph?.afterChange;
  if (typeof after === 'function') after.call(graph);
}

/** Tell the observers of an edited graph, and of the workflow root holding it, without an undo step. */
export function announceComfyGraphEdit(graph: UnknownRecord | null | undefined): void {
  announceComfyGraphChange(graph);
  const root = graph ? comfyRootGraph(graph) : null;
  if (root !== graph) announceComfyGraphChange(root);
}

/** Resolve both graph capabilities at setup, then dispatch to the current method on each original receiver. */
export function captureComfyGraphHistory(readGraph: () => UnknownRecord) {
  return {
    before: captureComfyHistoryMethod(readGraph(), 'beforeChange'),
    after: captureComfyHistoryMethod(readGraph(), 'afterChange'),
  };
}

/**
 * Make one edit of a graph one undo step of its workflow.
 *
 * Comfy records a step only when the graph it opens on has a canvas. The graph inside a Cube has
 * none until someone opens the Cube, so the step always opens on the workflow's root and the edited
 * graph's own step runs inside it, which tells that graph's observers. Comfy counts nested steps
 * and records them as one.
 */
export function captureComfyGraphEdit(
  graph: UnknownRecord | null | undefined,
): (write: () => void) => void {
  if (!graph) return (write) => write();
  const own = captureGraphStep(graph);
  const root = comfyRootGraph(graph);
  if (root === graph) return own;
  const workflow = captureGraphStep(root);
  return (write) => workflow(() => own(write));
}

/**
 * Bracket one write in a graph's own history step.
 *
 * Both hooks are taken when the edit starts, before the editor reads the field, and that pair
 * opens and closes the step even if a hook is replaced during the write, so the step always
 * balances. A graph with no history hooks has no undo to keep and its write runs alone; a graph
 * without a usable pair cannot keep the step and the edit is refused before it changes anything.
 */
function captureGraphStep(graph: UnknownRecord): (write: () => void) => void {
  const before = graph.beforeChange;
  const after = graph.afterChange;
  if (before == null && after == null) return (write) => write();
  if (typeof before !== 'function' || typeof after !== 'function')
    throw new TypeError('Comfy graph history is incomplete; the field was not changed.');
  return (write) => {
    before.call(graph);
    try {
      write();
    } finally {
      after.call(graph);
    }
  };
}
