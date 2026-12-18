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
/** Define what crosses between the page and the model search worker, and admit it as values. */
import type { LoraScore } from '../../../sugarprompt/services/src/index.js';
import { isRecord } from '../types/common.js';

/** Each surface holds its own ordered view of the catalog in the worker. */
export type Surface = 'inline' | 'chooser' | 'field';

/** The compact projection of one model the worker matches and ranks. */
export interface SearchRow {
  readonly id: string;
  readonly value: string;
  readonly title: string;
  readonly text: string;
}

/** Either the rows and order a surface's view changed to, or one query against that view. */
export type SearchRequest = { readonly surface: Surface } & (
  | { readonly changed: readonly SearchRow[]; readonly order?: readonly string[] }
  | { readonly terms: readonly string[]; readonly candidates: readonly string[] | null }
);

/** A ranked inline match, addressed by its position in the page's snapshot. */
export type SearchHit = LoraScore & { readonly position: number };

/** Inline queries answer with ranked hits; the browsing surfaces answer with positions. */
export type SearchResult = readonly (SearchHit | number)[];

const SURFACES: ReadonlySet<unknown> = new Set<Surface>(['inline', 'chooser', 'field']);

function isSurface(value: unknown): value is Surface {
  return SURFACES.has(value);
}

function isStrings(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === 'string');
}

function isSearchRow(value: unknown): value is SearchRow {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.value === 'string' &&
    typeof value.title === 'string' &&
    typeof value.text === 'string'
  );
}

/** Admit a worker request independently of the browser's untyped message event. */
export function readModelSearchRequest(value: unknown): SearchRequest {
  if (isRecord(value)) {
    const { surface, changed, order, terms, candidates } = value;
    if (isSurface(surface)) {
      if (
        Array.isArray(changed) &&
        changed.every(isSearchRow) &&
        (order === undefined || isStrings(order))
      )
        return { surface, changed, ...(order === undefined ? {} : { order }) };
      if (isStrings(terms) && (candidates === null || isStrings(candidates)))
        return { surface, terms, candidates };
    }
  }
  throw new Error('Invalid model search request.');
}
