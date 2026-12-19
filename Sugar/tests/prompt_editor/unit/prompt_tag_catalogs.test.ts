/** @jest-environment node */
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
/** Prove editors wait for the page's tag catalog, share it, and adopt the newest one. */
import { expect, jest, test } from '@jest/globals';
import {
  followPromptTagCatalog,
  promptTagConfiguration,
  PromptTagCatalogs,
} from '../../../frontend/comfyui/ui/prompt_editor/runtime/BundledPromptTags.js';
import type { PromptTagCatalogRequest } from '../../../frontend/comfyui/ui/prompt_editor/runtime/BundledPromptTagSource.js';
import type { PromptTagLists } from '../../../frontend/comfyui/ui/autocomplete_lists/application/AutocompleteListLibrary.js';
import type { PromptTagListSource } from '../../../frontend/comfyui/ui/prompt_editor/PromptTagListSource.js';
import {
  openTagCatalog,
  packTagCatalog,
} from '../../../frontend/sugarprompt/services/src/index.js';

/** A preparation the test answers by hand, packing a small catalog with each request's lists. */
function heldPreparation() {
  const requests: { request: PromptTagCatalogRequest; answer(): void; fail(): void }[] = [];
  const prepare = (request: PromptTagCatalogRequest): Promise<unknown> =>
    new Promise((resolve, reject) => {
      requests.push({
        request,
        answer: () =>
          resolve(
            structuredClone(
              packTagCatalog({
                revision: request.revision,
                bundled: [{ tag: 'blue_eyes', popularity: 9 }],
                customTags: [...request.custom],
                censoredTags: [...request.censored],
              }),
            ),
          ),
        fail: () => reject(new Error('preparation failed')),
      });
    });
  return { requests, prepare };
}

/** Lists of one revision that add one custom tag. */
function lists(revision: string, custom: string): PromptTagLists {
  return { revision, custom: [custom], censored: [] };
}

/** Let settled preparations run their continuations. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
}

test('editors get no catalog until it is prepared, then one shared catalog', async () => {
  const held = heldPreparation();
  const catalogs = new PromptTagCatalogs(held.prepare);
  const ready = jest.fn();
  expect(catalogs.catalog(null, ready, jest.fn())).toBeNull();
  expect(catalogs.catalog(null, ready, jest.fn())).toBeNull();
  expect(held.requests).toHaveLength(1);
  held.requests[0]?.answer();
  await settle();
  expect(ready).toHaveBeenCalledTimes(1);
  const catalog = catalogs.catalog(null, ready, jest.fn());
  expect(catalog?.search('blue')[0]?.tag).toBe('blue eyes');
  expect(catalogs.catalog(null, ready, jest.fn())).toBe(catalog);
  expect(held.requests).toHaveLength(1);
});

test('newer lists supersede a catalog still being prepared while the older one stays usable', async () => {
  const held = heldPreparation();
  const catalogs = new PromptTagCatalogs(held.prepare);
  catalogs.catalog(null, jest.fn(), jest.fn());
  held.requests[0]?.answer();
  await settle();
  const first = catalogs.catalog(null, jest.fn(), jest.fn());
  const older = lists('1', 'older tag'),
    newer = lists('2', 'newer tag');
  expect(catalogs.catalog(older, jest.fn(), jest.fn())).toBe(first);
  const ready = jest.fn();
  expect(catalogs.catalog(newer, ready, jest.fn())).toBe(first);
  held.requests[1]?.answer();
  held.requests[2]?.answer();
  await settle();
  expect(ready).toHaveBeenCalled();
  expect(catalogs.catalog(newer, jest.fn(), jest.fn())?.search('newer')[0]?.tag).toBe('newer tag');
  expect(held.requests.map((entry) => entry.request.custom)).toEqual([
    [],
    ['older tag'],
    ['newer tag'],
  ]);
});

test('an editor waits for the first catalog, then mounts at once while newer lists are prepared', async () => {
  const held = heldPreparation();
  const catalogs = new PromptTagCatalogs(held.prepare);
  let mounted = false;
  const waiting = catalogs.prepared(null, jest.fn()).then(() => {
    mounted = true;
  });
  await settle();
  expect(mounted).toBe(false);
  held.requests[0]?.answer();
  await waiting;
  expect(catalogs.catalog(null, jest.fn(), jest.fn())).not.toBeNull();
  await catalogs.prepared(lists('4', 'later'), jest.fn());
  expect(held.requests).toHaveLength(1);
});

test('an editor whose catalog cannot be prepared mounts without one once the failure is heard', async () => {
  const held = heldPreparation();
  const catalogs = new PromptTagCatalogs(held.prepare);
  const report = jest.fn();
  const waiting = catalogs.prepared(null, report);
  const sharing = catalogs.prepared(null, jest.fn());
  held.requests[0]?.fail();
  await Promise.all([waiting, sharing]);
  expect(report).toHaveBeenCalledTimes(1);
  expect(held.requests).toHaveLength(1);
  expect(catalogs.catalog(null, jest.fn(), jest.fn())).toBeNull();
});

test('a failed preparation is reported, and the next request prepares again', async () => {
  const held = heldPreparation();
  const catalogs = new PromptTagCatalogs(held.prepare);
  const ready = jest.fn(),
    report = jest.fn();
  catalogs.catalog(null, ready, report);
  held.requests[0]?.fail();
  await settle();
  expect(report).toHaveBeenCalledTimes(1);
  expect(ready).not.toHaveBeenCalled();
  expect(catalogs.catalog(null, ready, report)).toBeNull();
  expect(held.requests).toHaveLength(2);
});

test('an editor adopts the catalog once the person is not using it, and stops when released', async () => {
  const held = heldPreparation();
  const catalogs = new PromptTagCatalogs(held.prepare);
  let changed: () => void = () => undefined;
  let current: PromptTagLists | null = null;
  const source: PromptTagListSource = {
    current: () => current,
    subscribe: (listener) => {
      changed = listener;
      return () => undefined;
    },
  };
  const offers: (() => void)[] = [];
  const adopted: string[] = [];
  const following = followPromptTagCatalog(
    source,
    (apply) => offers.push(apply),
    (catalog) => adopted.push(catalog.revision),
    jest.fn(),
    catalogs,
  );
  expect(following.initial).toBeNull();
  held.requests[0]?.answer();
  await settle();
  expect(adopted).toEqual([]);
  offers.shift()?.();
  expect(adopted).toHaveLength(1);
  current = lists('3', 'mine');
  changed();
  offers.shift()?.();
  held.requests[1]?.answer();
  await settle();
  following.stop();
  offers.shift()?.();
  expect(adopted).toHaveLength(1);
});

test('an editor without a catalog yet holds spellcheck back so tag words are not underlined', () => {
  expect(promptTagConfiguration(null, null)).toEqual({
    tagCompletionCatalog: null,
    spellcheckSession: null,
  });
  const catalog = openTagCatalog(
    packTagCatalog({
      revision: 'r',
      bundled: [{ tag: 'blue_eyes', popularity: 9 }],
      customTags: [],
      censoredTags: [],
    }),
  );
  expect(promptTagConfiguration(catalog, null)).toEqual({
    tagCompletionCatalog: catalog,
    tagLexicon: catalog.lexicon,
    spellcheckSession: null,
  });
});
