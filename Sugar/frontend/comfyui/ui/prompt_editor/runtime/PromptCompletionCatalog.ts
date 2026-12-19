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
 * The completion catalog a prompt's editor holds: one object that always searches the library as
 * it is now. The model library publishes a new catalog for every change to any model. An editor
 * given each of those would treat every one as a new capability, and prepare and draw its whole
 * prompt again. It is given this instead, and a new one only when the library's authority changes,
 * which an editor does show: names it cannot find are unknown until the library is complete.
 *
 * Ordering by compatibility needs the prompt's place in the graph. The catalog reads it once and
 * keeps it while the person types, because the graph cannot change under a focused prompt. It reads
 * it again after the editor takes focus again and after the library changes.
 */
import {
  orderCompatibleModels,
  type ModelCompatibilityContext,
} from '../../model_library/ModelCompatibility.js';
import type { ModelCatalogItem } from '../../model_library/ModelCatalog.js';
import type { PromptEditorApi } from '../../../../sugarprompt/editor/src/contracts.js';
import type { LoraCompletionCatalog } from '../../../../sugarprompt/services/src/index.js';

/** The revision an editor sees for the library, whichever catalog currently answers for it. */
export const PROMPT_LIBRARY_REVISION = 'library';

/** Follow the library's catalogs and hold the one object an editor completes from. */
export class PromptCompletionCatalog {
  #current: LoraCompletionCatalog | null = null;
  #held: LoraCompletionCatalog | null = null;
  #model: (backendValue: string) => ModelCatalogItem | null = () => null;
  #compatibility: { readonly context: ModelCompatibilityContext | null } | null = null;

  /** `filtering` is the person's live setting; `readCompatibility` is the host lookup it guards. */
  constructor(
    private readonly filtering: () => boolean = () => false,
    private readonly readCompatibility: () => ModelCompatibilityContext | null = () => null,
  ) {}

  /** Read the prompt's compatibility from the host again each time `editor` takes focus. */
  followFocus(editor: HTMLElement): void {
    editor.addEventListener('focusin', () => {
      this.#compatibility = null;
    });
  }

  /** Change editor configuration only when the catalog's authority changes. */
  present(
    editor: Pick<PromptEditorApi, 'setLoraCompletionCatalog' | 'refreshLoraCompletions'>,
    catalog: LoraCompletionCatalog | null,
    model: (backendValue: string) => ModelCatalogItem | null,
  ): void {
    const previous = this.#held;
    const completion = this.follow(catalog, model);
    if (previous === completion) editor.refreshLoraCompletions();
    else editor.setLoraCompletionCatalog(completion);
  }

  /** Search `next` from now on; the returned catalog is the same object unless authority changed. */
  follow(
    next: LoraCompletionCatalog | null,
    model?: (backendValue: string) => ModelCatalogItem | null,
  ): LoraCompletionCatalog | null {
    if (model) this.#model = model;
    this.#current = next;
    this.#compatibility = null;
    if (!next) this.#held = null;
    else if (this.#held?.authoritative !== next.authoritative)
      this.#held = Object.freeze({
        revision: PROMPT_LIBRARY_REVISION,
        authoritative: next.authoritative,
        ...(next.searchAsync
          ? {
              searchAsync: async (query: string, current: () => boolean) => {
                const source = this.#current;
                const rows = await source?.searchAsync?.(query, current);
                if (!current() || source !== this.#current || !rows) return [];
                return orderCompatibleModels(rows, this.#context(), (row) =>
                  this.#model(row.item.model.backendValue),
                );
              },
            }
          : {}),
        search: (query: string) =>
          orderCompatibleModels(this.#current?.search(query) ?? [], this.#context(), (row) =>
            this.#model(row.item.model.backendValue),
          ),
      });
    return this.#held;
  }

  #context(): ModelCompatibilityContext | null {
    if (!this.filtering()) return null;
    return (this.#compatibility ??= { context: this.readCompatibility() }).context;
  }
}
