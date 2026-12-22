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
 * Read the native /queue response, once for showing jobs and once for acting on their absence.
 *
 * A listing shows whatever rows it can read. A caller that ends a job because the queue no longer
 * holds it needs the whole reply, so the two readings share the row form and nothing else.
 */
import { isRecord } from '../types/common.js';

interface QueuedPrompt {
  readonly id: string;
  readonly extraData: unknown;
}

/** The jobs ComfyUI's queue holds, or why its reply cannot say. */
export type ComfyQueueHoldings =
  | { readonly recognized: true; readonly ids: ReadonlySet<string> }
  | { readonly recognized: false; readonly reason: string };

/** Visit running before pending, reading extra data only when a consumer requests it. */
export function* comfyQueuedPrompts(queue: unknown): IterableIterator<QueuedPrompt> {
  if (!isRecord(queue)) return;
  for (const key of ['queue_running', 'queue_pending'] as const) {
    const entries: unknown[] = Array.isArray(queue[key]) ? queue[key] : [];
    for (const entry of entries) {
      if (!isQueueRow(entry)) continue;
      yield {
        id: entry[1],
        get extraData(): unknown {
          return entry[3];
        },
      };
    }
  }
}

/**
 * Read every job the queue holds, for a caller that acts on a job being absent.
 *
 * One list or row that cannot be read makes the whole reply unrecognized: a job cannot be called
 * absent from a reply that may have left it out.
 */
export function comfyQueueHoldings(queue: unknown): ComfyQueueHoldings {
  if (!isRecord(queue)) return { recognized: false, reason: 'the reply is not an object' };
  const ids = new Set<string>();
  for (const key of ['queue_running', 'queue_pending'] as const) {
    const entries: unknown = queue[key];
    if (!Array.isArray(entries)) return { recognized: false, reason: `${key} is not a list` };
    for (const entry of entries) {
      if (!isQueueRow(entry))
        return { recognized: false, reason: `${key} holds a row without a job id` };
      ids.add(entry[1]);
    }
  }
  return { recognized: true, ids };
}

/** A queue row carries its job id second, after its queue number. */
function isQueueRow(entry: unknown): entry is [unknown, string, ...unknown[]] {
  return Array.isArray(entry) && typeof entry[1] === 'string';
}
