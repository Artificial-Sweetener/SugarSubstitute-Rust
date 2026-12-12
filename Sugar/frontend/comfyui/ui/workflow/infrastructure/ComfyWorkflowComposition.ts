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
/** Read and replace SugarCubes composition metadata on Comfy workflow documents and live graphs. */
import {
  comfyGraphExtraField,
  reflectedComfyGraphExtra,
  trySetComfyGraphExtra,
} from '../../graph/ComfyGraphExtra.js';
import { isRecord } from '../../types/common.js';

type Metadata = Record<string, unknown>;
const COMPOSITION_KEY = 'sugarcubes_composition';

/** Read composition from a serialized import before decoding its writer-specific fields. */
export function importedComposition(workflow: Metadata): Metadata | null {
  const value = comfyGraphExtraField(workflow, COMPOSITION_KEY, null);
  return isRecord(value) ? value : null;
}

/** Read the current live graph extra once when resolving an exact input value. */
export function graphComposition(root: object): Metadata | null {
  const extra: unknown = reflectedComfyGraphExtra(root);
  const value = isRecord(extra) ? extra[COMPOSITION_KEY] : null;
  return isRecord(value) ? value : null;
}

/** Replace both metadata records, retaining sibling entries and other writers' composition fields. */
export function updateGraphComposition(
  root: object,
  update: (current: Metadata) => Metadata,
): void {
  const held: unknown = reflectedComfyGraphExtra(root);
  const extra = isRecord(held) ? held : {};
  trySetComfyGraphExtra(root, withComposition(extra, update));
}

/** Prepare composition alongside other metadata for a single native graph write. */
export function withComposition(
  extra: Metadata,
  update: (current: Metadata) => Metadata | null,
): Metadata {
  const current = isRecord(extra[COMPOSITION_KEY]) ? extra[COMPOSITION_KEY] : {};
  const changes = update(current);
  return changes
    ? {
        ...extra,
        [COMPOSITION_KEY]: { ...current, schema_version: 1, ...changes },
      }
    : extra;
}
