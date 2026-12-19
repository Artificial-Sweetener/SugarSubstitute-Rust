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
 * A library publishes a new catalog for every change to any model. What an editor is given stays
 * the same object while what it shows is unchanged, so it prepares and draws nothing again.
 */
import { ModelSearch } from '../../../frontend/comfyui/ui/model_library/ModelSearch.js';
import type { SearchRequest } from '../../../frontend/comfyui/ui/model_library/ModelSearchTransport.js';
import { modelPickerChoices } from '../../../frontend/comfyui/ui/model_library/ModelPickerChoices.js';
import { expect, test } from '@jest/globals';
import {
  PROMPT_LIBRARY_REVISION,
  PromptCompletionCatalog,
} from '../../../frontend/comfyui/ui/prompt_editor/runtime/PromptCompletionCatalog.js';
import {
  LARGE_LIBRARY_ROWS,
  sameLoraResources,
} from '../../../frontend/sugarprompt/services/src/index.js';
import type {
  LoraCompletionCatalog,
  LoraResource,
  LoraSuggestion,
} from '../../../frontend/sugarprompt/services/src/index.js';

function library(authoritative: boolean, found: readonly LoraSuggestion[]): LoraCompletionCatalog {
  return { revision: String(Math.random()), authoritative, search: () => found };
}

test('an editor keeps one completion catalog that searches the library as it is now', () => {
  const first = [{ display: 'first' }] as unknown as readonly LoraSuggestion[];
  const second = [{ display: 'second' }] as unknown as readonly LoraSuggestion[];
  const completion = new PromptCompletionCatalog();
  const held = completion.follow(library(true, first));
  expect(held?.revision).toBe(PROMPT_LIBRARY_REVISION);
  expect(held?.search('x')).toBe(first);
  // The library published again: the same object, answering from the newer catalog.
  expect(completion.follow(library(true, second))).toBe(held);
  expect(held?.search('x')).toBe(second);
  // A scan began: names not found are no longer certain to be missing, which an editor shows.
  const scanning = completion.follow(library(false, second));
  expect(scanning).not.toBe(held);
  expect(scanning?.authoritative).toBe(false);
  expect(completion.follow(null)).toBeNull();
});

test('searches reuse one compatibility read until the prompt takes focus or the library changes', async () => {
  let reads = 0;
  let filtering = true;
  const owner = new PromptCompletionCatalog(
    () => filtering,
    () => {
      reads += 1;
      return null;
    },
  );
  const editor = document.createElement('div');
  owner.followFocus(editor);
  const first = library(true, []);
  const held = owner.follow({ ...first, searchAsync: async () => [] });
  for (const query of ['e', 'ex', 'e']) held?.search(query);
  await held?.searchAsync?.('exa', () => true);
  expect(reads).toBe(1);
  editor.dispatchEvent(new FocusEvent('focusin'));
  held?.search('ex');
  held?.search('exa');
  expect(reads).toBe(2);
  // A newer library may answer from another place in the graph.
  owner.follow({ ...first, searchAsync: async () => [] });
  held?.search('ex');
  expect(reads).toBe(3);
  // With the filter off, searching asks the host nothing.
  filtering = false;
  editor.dispatchEvent(new FocusEvent('focusin'));
  held?.search('e');
  expect(reads).toBe(3);
});

test('two resolutions are the same when they show the same models, words and pictures', () => {
  const picture = { status: 'ready', url: 'http://localhost/a.png', width: 4, height: 4 } as const;
  const found: LoraResource = {
    name: 'ink',
    resolution: 'found',
    model: { promptName: 'style/ink', backendValue: 'style/ink.safetensors', basename: 'ink' },
    title: 'Ink',
    subtitle: null,
    triggerWords: ['ink wash'],
    thumbnail: picture,
    modelPageUrl: null,
  };
  const snapshot = (...resources: LoraResource[]) => ({ status: 'ready' as const, resources });
  const missing: LoraResource = { name: 'gone', resolution: 'missing' };
  expect(sameLoraResources(snapshot(found, missing), snapshot({ ...found }, { ...missing }))).toBe(
    true,
  );
  for (const changed of [
    { ...found, title: 'Ink Wash' },
    { ...found, triggerWords: ['ink wash', 'sumi'] },
    { ...found, thumbnail: { ...picture } },
    { name: 'ink', resolution: 'ambiguous', candidateCount: 2 } satisfies LoraResource,
  ])
    expect(sameLoraResources(snapshot(found), snapshot(changed))).toBe(false);
  expect(sameLoraResources(snapshot(found), snapshot(found, missing))).toBe(false);
  expect(sameLoraResources(snapshot(found), { status: 'unavailable', resources: [found] })).toBe(
    false,
  );
});

test('only a change in completion authority replaces the active catalog', () => {
  const owner = new PromptCompletionCatalog();
  const changes: (boolean | null | 'refresh')[] = [];
  const editor = {
    setLoraCompletionCatalog: (catalog: LoraCompletionCatalog | null) => {
      changes.push(catalog?.authoritative ?? null);
    },
    refreshLoraCompletions: () => {
      changes.push('refresh');
    },
  };
  for (const authoritative of [false, false, true, true])
    owner.present(editor, library(authoritative, []), () => null);
  owner.present(editor, null, () => null);
  expect(changes).toEqual([false, 'refresh', true, 'refresh', null]);
});
test('a held catalog follows asynchronous searches across revisions without running synchronous ranking', async () => {
  const owner = new PromptCompletionCatalog();
  const first = library(true, []);
  const newer = [{ display: 'new' }] as unknown as readonly LoraSuggestion[];
  const held = owner.follow({ ...first, searchAsync: async () => [] });
  owner.follow({ ...first, searchAsync: async (query) => (query === 'new' ? newer : []) });
  expect(await held?.searchAsync?.('new', () => true)).toBe(newer);
});

test('the worker indexes each library once and drops queued searches whose caret moved', async () => {
  const sent: SearchRequest[] = [];
  const worker = {
    postMessage(request: SearchRequest) {
      sent.push(request);
    },
    terminate() {},
    onmessage: null,
  } as unknown as Worker;
  const gateway = new ModelSearch(
    (error) => {
      throw error;
    },
    () => worker,
  );
  const source = {
    items: [],
    revision: 1,
    resolve: (): LoraSuggestion => {
      throw Error('unexpected match');
    },
  };
  const fallback = () => {
    throw Error('unexpected synchronous search');
  };
  let caret = 1;
  const first = gateway.search(source, 'a', () => caret === 1, fallback);
  const skipped = gateway.search(source, 'ab', () => caret === 2, fallback);
  caret = 3;
  const latest = gateway.search(source, 'abc', () => caret === 3, fallback);
  expect(await skipped).toEqual([]);
  expect(sent).toEqual([
    { surface: 'inline', changed: [], order: [] },
    { surface: 'inline', terms: ['a'], candidates: null },
  ]);
  const reply = () => worker.onmessage?.call(worker, new MessageEvent('message', { data: [] }));
  reply();
  expect(sent[2]).toEqual({ surface: 'inline', terms: ['abc'], candidates: null });
  reply();
  await Promise.all([first, latest]);
  const revised = { ...source, revision: 2 };
  const next = gateway.search(revised, 'abc', () => true, fallback);
  expect(sent[3]).toEqual({ surface: 'inline', terms: ['abc'], candidates: null });
  gateway.dispose();
  expect(await next).toEqual([]);
});

test('a result from a replaced library cannot override the current matches', async () => {
  const owner = new PromptCompletionCatalog();
  const first = library(true, []);
  const held = owner.follow({
    ...first,
    searchAsync: async () => [{ display: 'obsolete' }] as unknown as readonly LoraSuggestion[],
  });
  const pending = held?.searchAsync?.('ob', () => true);
  owner.follow({ ...first, searchAsync: async () => [] });
  expect(await pending).toEqual([]);
});

test('worker startup failure falls back once and leaves later searches usable', async () => {
  const errors: unknown[] = [];
  const gateway = new ModelSearch(
    (error) => errors.push(error),
    () => {
      throw Error('worker unavailable');
    },
  );
  const source = {
    items: [],
    revision: 1,
    resolve: (): LoraSuggestion => {
      throw Error('unexpected match');
    },
  };
  const found = [{ display: 'ink' }] as unknown as readonly LoraSuggestion[];
  for (const query of ['i', 'in'])
    expect(
      await gateway.search(
        source,
        query,
        () => true,
        () => found,
      ),
    ).toBe(found);
  expect(errors).toHaveLength(1);
  gateway.dispose();
});

test('only changed search fields reach the worker; a stale database shortlist falls back locally', async () => {
  const messages: SearchRequest[] = [];
  const worker = {
    postMessage(message: SearchRequest) {
      messages.push(message);
    },
    terminate() {},
    onmessage: null,
  } as unknown as Worker;
  const terms: string[] = [];
  const gateway = new ModelSearch(
    (error) => {
      throw error;
    },
    () => worker,
    async (_revision, term) => {
      terms.push(term);
      return null;
    },
  );
  // The server shortlists only a large library whose rows it marked as indexed.
  const items = modelPickerChoices([], 'loras', [
    'a.safetensors',
    'b.safetensors',
    ...Array.from({ length: LARGE_LIBRARY_ROWS }, (_unused, i) => `m${String(i)}.safetensors`),
  ]).map((row) => ({ ...row, searchIndexed: true }));
  const source = {
    items,
    revision: 4,
    resolve: (): LoraSuggestion => {
      throw Error('unexpected result');
    },
  };
  const run = async (next: typeof source) => {
    const pending = gateway.search(
      next,
      'Ink BLUE',
      () => true,
      () => [],
    );
    await Promise.resolve();
    worker.onmessage?.call(worker, new MessageEvent('message', { data: [] }));
    await pending;
  };
  await run(source);
  const first = messages[0];
  if (!first || !('changed' in first)) throw new Error('The library was not sent first.');
  expect(first.changed).toHaveLength(items.length);
  expect(first.changed.slice(0, 2)).toMatchObject([
    { value: 'a.safetensors' },
    { value: 'b.safetensors' },
  ]);
  expect(JSON.stringify(messages[0])).not.toContain('thumbnails');
  expect(terms).toEqual(['blue']);
  expect(messages[1]).toEqual({ surface: 'inline', terms: ['ink', 'blue'], candidates: null });
  await run({
    ...source,
    revision: 5,
    items: items.map((row) => ({ ...row, description: 'cosmetic' })),
  });
  expect(messages).toHaveLength(3);
  await run({
    ...source,
    revision: 6,
    items: items.map((row, i) => (i === 1 ? { ...row, searchText: 'blue ink' } : row)),
  });
  expect(messages[3]).toMatchObject({ changed: [{ value: 'b.safetensors', text: 'blue ink' }] });
  gateway.dispose();
});
