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
/** Pack the bundled tag snapshot with a person's autocomplete lists, reading the snapshot once. */
import tags from '../assets/danbooru-tags.txt';
import type { BundledTag, PackedTagCatalog } from '../../../../sugarprompt/services/src/index.js';
import { bundledPromptTags, packPromptTagCatalog } from './PromptTagCatalog.js';

/** What a catalog is prepared from besides the bundled snapshot. */
export interface PromptTagCatalogRequest {
  readonly revision: string;
  readonly custom: readonly string[];
  readonly censored: readonly string[];
}

/** Accept a request that crossed into a worker only when every part is the expected kind. */
export function readPromptTagCatalogRequest(value: unknown): PromptTagCatalogRequest {
  const strings = (list: unknown): list is string[] =>
    Array.isArray(list) && list.every((item) => typeof item === 'string');
  if (value === null || typeof value !== 'object') throw new TypeError('Invalid tag request');
  const revision: unknown = Reflect.get(value, 'revision'),
    custom: unknown = Reflect.get(value, 'custom'),
    censored: unknown = Reflect.get(value, 'censored');
  if (typeof revision !== 'string' || !strings(custom) || !strings(censored))
    throw new TypeError('Invalid tag request');
  return { revision, custom, censored };
}

let bundled: readonly BundledTag[] | undefined;

/** Pack the catalog `request` describes. */
export function packBundledPromptTags(request: PromptTagCatalogRequest): PackedTagCatalog {
  bundled ??= bundledPromptTags(tags);
  return packPromptTagCatalog(bundled, request.revision, request.custom, request.censored);
}
