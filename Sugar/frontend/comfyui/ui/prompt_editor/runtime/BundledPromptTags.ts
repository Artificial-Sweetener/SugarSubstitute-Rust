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
 * Share one prepared tag catalog across editor and renderer lifetimes, per autocomplete lists.
 *
 * Preparing the bundled snapshot takes most of a second, so a dedicated worker prepares it and
 * the page only opens the packed result. The page stays responsive meanwhile, and its native
 * prompt boxes take typing until an editor with the catalog replaces them.
 */
import {
  openTagCatalog,
  readPackedTagCatalog,
  type SpellcheckGateway,
  type SpellcheckSession,
  type TagCompletionCatalog,
} from '../../../../sugarprompt/services/src/index.js';
import type { PromptTagLists } from '../../autocomplete_lists/application/AutocompleteListLibrary.js';
import type { PromptTagListSource } from '../PromptTagListSource.js';
import type { PromptTagCatalogRequest } from './BundledPromptTagSource.js';
import { spellcheckSessionFor } from './PromptSpellcheckSessions.js';

const BUNDLED_REVISION = 'sha256:38a5b8d1ff959d927d47423191575ea1281ee0c5e1a77e5773967ca1dfab5f82';

/** Prepare one packed catalog, reporting what it recovered from; the answer is checked before use. */
export type PromptTagPreparation = (
  request: PromptTagCatalogRequest,
  report: (cause: unknown) => void,
) => Promise<unknown>;

/** The catalogs of the newest autocomplete lists, prepared one at a time and newest first. */
export class PromptTagCatalogs {
  #newest: {
    readonly lists: PromptTagLists | null;
    readonly catalog: TagCompletionCatalog;
  } | null = null;
  #preparing: Preparing | null = null;
  readonly #ready = new Set<() => void>();
  readonly #prepare: PromptTagPreparation;

  /** Prepare catalogs through `prepare`. */
  constructor(prepare: PromptTagPreparation) {
    this.#prepare = prepare;
  }

  /**
   * The catalog of `lists`, or the newest one prepared while that one is still being prepared.
   *
   * Null until a first catalog exists. When the answer is not yet the catalog of `lists`, `ready`
   * runs once it is, and `report` hears why if it cannot be prepared.
   */
  catalog(
    lists: PromptTagLists | null,
    ready: () => void,
    report: (cause: unknown) => void,
  ): TagCompletionCatalog | null {
    if (this.#newest?.lists === lists) return this.#newest.catalog;
    this.#ready.add(ready);
    this.#request(lists, report);
    return this.#newest?.catalog ?? null;
  }

  /**
   * Wait until an editor can mount with a catalog: the page has one, or the preparation that
   * would give it one has ended. An editor mounted after a failure that `report` heard has no
   * tag completion, and takes the catalog if a later preparation succeeds.
   */
  async prepared(lists: PromptTagLists | null, report: (cause: unknown) => void): Promise<void> {
    if (this.#newest) return;
    await this.#request(lists, report).settled;
  }

  /** Start preparing `lists` unless it is already being prepared. */
  #request(lists: PromptTagLists | null, report: (cause: unknown) => void): Preparing {
    if (this.#preparing?.lists === lists) return this.#preparing;
    let settle = (): void => undefined;
    const preparing: Preparing = {
      lists,
      settled: new Promise<void>((resolve) => {
        settle = resolve;
      }),
    };
    this.#preparing = preparing;
    void this.#prepareFor(preparing, report).finally(settle);
    return preparing;
  }

  /** Prepare the catalog of one lists revision; a newer request supersedes it. */
  async #prepareFor(preparing: Preparing, report: (cause: unknown) => void): Promise<void> {
    const { lists } = preparing;
    try {
      const packed = readPackedTagCatalog(
        await this.#prepare(
          {
            revision: lists ? `${BUNDLED_REVISION}:lists:${lists.revision}` : BUNDLED_REVISION,
            custom: lists?.custom ?? [],
            censored: lists?.censored ?? [],
          },
          report,
        ),
      );
      if (this.#preparing !== preparing) return;
      this.#newest = { lists, catalog: openTagCatalog(packed) };
    } catch (cause: unknown) {
      if (this.#preparing === preparing) report(cause);
      return;
    } finally {
      if (this.#preparing === preparing) this.#preparing = null;
    }
    const ready = [...this.#ready];
    this.#ready.clear();
    for (const listener of ready) listener();
  }
}

/** One lists revision being prepared, and when its preparation ends, however it ends. */
interface Preparing {
  readonly lists: PromptTagLists | null;
  readonly settled: Promise<void>;
}

/** Prepare a catalog in a dedicated worker that ends once it has answered. */
function prepareInWorker(request: PromptTagCatalogRequest): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./PromptTagCatalogWorker.js', import.meta.url), {
      type: 'module',
      name: 'SugarCubes prompt tags',
    });
    const settle = (finish: () => void): void => {
      worker.terminate();
      finish();
    };
    worker.addEventListener('message', (event) => settle(() => resolve(event.data)));
    worker.addEventListener('messageerror', () =>
      settle(() => reject(new Error('The prompt tag worker sent an unreadable catalog.'))),
    );
    worker.addEventListener('error', (event) =>
      settle(() => reject(new Error(event.message || 'The prompt tag worker failed.'))),
    );
    worker.postMessage(request);
  });
}

/**
 * Prepare in the worker; a host that refuses or loses it prepares on the page instead, once the
 * page has painted, so prompts keep their completions.
 */
async function prepareAwayFromInput(
  request: PromptTagCatalogRequest,
  report: (cause: unknown) => void,
): Promise<unknown> {
  try {
    return await prepareInWorker(request);
  } catch (cause: unknown) {
    report(cause);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const { packBundledPromptTags } = await import('./BundledPromptTagSource.js');
    return packBundledPromptTags(request);
  }
}

/** Every editor of the page shares these catalogs. */
export const promptTagCatalogs = new PromptTagCatalogs(prepareAwayFromInput);

/** Wait until an editor following `lists` can mount with the page's tag catalog. */
export function promptTagsPrepared(
  lists: PromptTagListSource,
  report: (cause: unknown) => void,
): Promise<void> {
  return promptTagCatalogs.prepared(lists.current(), report);
}

/**
 * Keep one editor on the catalog of the current autocomplete lists.
 *
 * @param lists The lists the editor follows.
 * @param offer Runs a catalog change once the person is not using the prompt.
 * @param adopt Installs a catalog in the editor.
 * @param report Hears why a catalog could not be prepared.
 * @param catalogs The page's shared catalogs.
 * @returns The catalog to mount with, null until the first one is prepared, and the release.
 */
export function followPromptTagCatalog(
  lists: PromptTagListSource,
  offer: (apply: () => void) => void,
  adopt: (catalog: TagCompletionCatalog) => void,
  report: (cause: unknown) => void,
  catalogs: PromptTagCatalogs = promptTagCatalogs,
): { readonly initial: TagCompletionCatalog | null; readonly stop: () => void } {
  let following = true;
  let adopted: TagCompletionCatalog | null = null;
  const current = (): TagCompletionCatalog | null =>
    catalogs.catalog(lists.current(), refresh, report);
  function refresh(): void {
    if (!following) return;
    offer(() => {
      const catalog = following ? current() : null;
      if (catalog && catalog !== adopted) adopt((adopted = catalog));
    });
  }
  adopted = current();
  const unsubscribe = lists.subscribe(refresh);
  return {
    initial: adopted,
    stop: () => {
      following = false;
      unsubscribe();
    },
  };
}

/** What one tag catalog configures in an editor. */
export interface PromptTagConfiguration {
  readonly tagCompletionCatalog: TagCompletionCatalog | null;
  readonly tagLexicon?: TagCompletionCatalog['lexicon'];
  readonly spellcheckSession: SpellcheckSession | null;
}

/**
 * Configure an editor for `catalog`, null when the page has none.
 *
 * Spellcheck waits for the catalog, whose lexicon keeps tag words from being underlined; checking
 * without it would underline them until it arrived.
 */
export function promptTagConfiguration(
  catalog: TagCompletionCatalog | null,
  spellcheck: SpellcheckGateway | null,
): PromptTagConfiguration {
  return catalog
    ? {
        tagCompletionCatalog: catalog,
        tagLexicon: catalog.lexicon,
        spellcheckSession: spellcheckSessionFor(spellcheck),
      }
    : { tagCompletionCatalog: null, spellcheckSession: null };
}
