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
/** Prepared host catalogs implement the supported adapter without consumer-owned matching or private scheduling machinery. */
import type { LoraCatalogSnapshot, LoraResource, LoraResourceAdapter } from './contracts.js';
import { readLoraCatalog } from './catalog-validation.js';
import { LoraCatalogIndex } from './catalog-index.js';
import { prepareLoraCompletion, schedulingName } from './completion-catalog.js';
import type { LoraCompletionOptions, LoraSuggestion } from './contracts.js';

/** The validated catalog and its index behind each adapter this module made, for the adapter that replaces it. */
const catalogs = new WeakMap<
  LoraResourceAdapter,
  {
    readonly catalog: LoraCatalogSnapshot;
    readonly names: Map<number, string>;
    readonly index: LoraCatalogIndex;
  }
>();

/** Validate/copy one immutable host catalog, build derived indexes once and expose exact-name resource resolution.
 * The host retains media URL ownership. Replace this adapter for catalog, authority or media changes.
 * Explicit completion options add ranked suggestions over the same captured model metadata.
 * Pass the adapter being replaced as `previous`: media it already described, unchanged in address
 * and size, keeps its descriptor, so a component's prepared pixels survive the replacement and
 * only media that changed is prepared again; and every model given as the same object as before
 * keeps its validated item, its index entries and its ranking, so replacing a catalog costs what
 * changed in it. An adapter this module did not make is ignored.
 */
export function createLoraCatalogAdapter(
  input: LoraCatalogSnapshot,
  completion?: LoraCompletionOptions,
  previous?: LoraResourceAdapter,
): LoraResourceAdapter {
  const replaced = previous ? catalogs.get(previous) : undefined;
  const catalog = readLoraCatalog(input, replaced?.catalog),
    index = replaced?.index.continuedBy(catalog.items) ?? new LoraCatalogIndex(catalog.items);
  const adapter: LoraResourceAdapter = Object.freeze({
    revision: catalog.revision,
    ...(completion === undefined
      ? {}
      : {
          completionCatalog: prepareLoraCompletion(catalog, completion, index),
        }),
    /** Resolve current names from prepared indexes; cancelled requests have no external work or publication side effects. */
    async resolve(names: readonly string[], signal: AbortSignal): Promise<readonly LoraResource[]> {
      if (
        !Array.isArray(names) ||
        names.some((name) => typeof name !== 'string' || !name.length) ||
        new Set(names).size !== names.length
      )
        throw new TypeError('Invalid LoRA lookup names');
      return Object.freeze(
        names.map((name): LoraResource => {
          if (signal.aborted) return Object.freeze({ name, resolution: 'unavailable' });
          if (!catalog.authoritative)
            return Object.freeze({ name, resolution: 'pending-authority' });
          const result = index.find(name);
          if (result.status === 'found')
            return Object.freeze({ name, resolution: 'found', ...result.item });
          return result.status === 'ambiguous'
            ? Object.freeze({
                name,
                resolution: 'ambiguous',
                candidateCount: result.candidateCount,
              })
            : Object.freeze({ name, resolution: 'missing' });
        }),
      );
    },
  });
  catalogs.set(adapter, { catalog, index, names: new Map() });
  return adapter;
}

/** Map a ranked position back through the original validated catalog and its ambiguity rules. */
export function resolvedLoraSuggestion(
  adapter: LoraResourceAdapter,
  position: number,
  match: Pick<LoraSuggestion, 'score' | 'matchKind'>,
): LoraSuggestion {
  const held = catalogs.get(adapter),
    item = held?.catalog.items[position];
  if (!held || !item) throw new TypeError('Unknown LoRA search position');
  let name = held.names.get(position);
  if (name === undefined) {
    name = schedulingName(item, held.index);
    held.names.set(position, name);
  }
  return Object.freeze({
    item,
    display: item.title || item.model.basename,
    scheduleName: name,
    score: match.score,
    matchKind: match.matchKind,
  });
}
