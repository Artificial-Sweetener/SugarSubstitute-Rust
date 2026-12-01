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
/** Read the native /queue response used by execution reconciliation and the generation queue. */
import { isRecord } from '../types/common.js';

interface QueuedPrompt {
  readonly id: string;
  readonly extraData: unknown;
}

/** Visit running before pending, reading extra data only when a consumer requests it. */
export function* comfyQueuedPrompts(queue: unknown): IterableIterator<QueuedPrompt> {
  if (!isRecord(queue)) return;
  for (const key of ['queue_running', 'queue_pending'] as const) {
    const entries: unknown[] = Array.isArray(queue[key]) ? queue[key] : [];
    for (const entry of entries) {
      if (!Array.isArray(entry) || typeof entry[1] !== 'string') continue;
      yield {
        id: entry[1],
        get extraData(): unknown {
          return entry[3];
        },
      };
    }
  }
}
