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
/** Read ComfyUI's reply to a history request for one job. */
import { isRecord } from '../types/common.js';

/** What ComfyUI's history says about one job. */
export type ComfyPromptHistoryEntry =
  | { readonly kind: 'recorded'; readonly entry: Readonly<Record<string, unknown>> }
  | { readonly kind: 'absent' }
  | { readonly kind: 'unrecognized' };

const ABSENT: ComfyPromptHistoryEntry = Object.freeze({ kind: 'absent' });
const UNRECOGNIZED: ComfyPromptHistoryEntry = Object.freeze({ kind: 'unrecognized' });

/**
 * Tell a job ComfyUI ran from one it has no record of.
 *
 * ComfyUI answers with the job's record under its id, and with an empty object for a job it never
 * ran. Any other reply says nothing about the job.
 */
export function comfyPromptHistoryEntry(history: unknown, id: string): ComfyPromptHistoryEntry {
  if (!isRecord(history) || Array.isArray(history)) return UNRECOGNIZED;
  if (!Object.hasOwn(history, id)) return Object.keys(history).length === 0 ? ABSENT : UNRECOGNIZED;
  const entry = history[id];
  return isRecord(entry) && !Array.isArray(entry) ? { kind: 'recorded', entry } : UNRECOGNIZED;
}
