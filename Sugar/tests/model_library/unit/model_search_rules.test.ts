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
 * Hold the browser's model search to the rules the server applies. The server is the authority:
 * `test_catalog_search.py` proves the shared vectors are what it publishes and answers, and these
 * tests prove the browser projects, sizes and shortlists the same way.
 */
import { readFileSync } from 'node:fs';
import { expect, test } from '@jest/globals';
import {
  decodeModelCatalog,
  type ModelCatalogItem,
} from '../../../frontend/comfyui/ui/model_library/ModelCatalog.js';
import {
  filterModelChoices,
  modelInFolder,
  modelMatchesSearch,
  modelPickerChoices,
  modelSearchText,
  searchTextMatches,
} from '../../../frontend/comfyui/ui/model_library/ModelPickerChoices.js';
import { ModelSearch } from '../../../frontend/comfyui/ui/model_library/ModelSearch.js';
import {
  LARGE_LIBRARY_ROWS,
  isLargeLibrary,
} from '../../../frontend/sugarprompt/services/src/index.js';

const vectors = JSON.parse(
  readFileSync('tests/model_library/support/model_search_vectors.json', 'utf8'),
) as {
  largeLibraryRows: number;
  shortlistTermLength: { min: number; max: number };
  searchText: { name: string; item: unknown; text: string }[];
};

/** Decode a published catalog row the way the page receives it. */
function published(item: unknown): ModelCatalogItem {
  const [decoded] = decodeModelCatalog({
    schemaVersion: 1,
    revision: 0,
    models: [item],
    fieldContracts: [],
  }).items;
  if (!decoded) throw new Error('fixture item missing');
  return decoded;
}

test.each(vectors.searchText)(
  'a row the server did not index is searched by the server projection: $name',
  ({ item, text }) => {
    const row = published(item);
    expect(row.searchText).toBeUndefined();
    expect(modelSearchText(row)).toBe(text);
    // The server's text wins wherever it is published.
    expect(modelSearchText({ ...row, searchText: 'published' })).toBe('published');
  },
);

test('a library is large from the row count at which the server indexes it', () => {
  expect(LARGE_LIBRARY_ROWS).toBe(vectors.largeLibraryRows);
  expect(isLargeLibrary(vectors.largeLibraryRows - 1)).toBe(false);
  expect(isLargeLibrary(vectors.largeLibraryRows)).toBe(true);
});

/** Run one browsing query and report the terms the server was asked to shortlist. */
async function shortlisted(items: readonly ModelCatalogItem[], query: string): Promise<string[]> {
  const asked: string[] = [];
  const worker = { postMessage() {}, terminate() {}, onmessage: null } as unknown as Worker;
  const service = new ModelSearch(
    (error) => {
      throw error;
    },
    () => worker,
    async (_revision, term) => {
      asked.push(term);
      return null;
    },
  );
  const pending = service.browser('chooser', items)(query, () => true);
  // A local scan is sent at once; a shortlisted one is sent when the server has answered.
  for (let turn = 0; turn < 8 && !worker.onmessage; turn++) await Promise.resolve();
  worker.onmessage?.call(worker, new MessageEvent('message', { data: [] }));
  await pending;
  service.dispose();
  return asked;
}

/** Build a list of catalog rows, marked the way the server marks an indexed library or not. */
function library(rows: number, indexed: boolean): readonly ModelCatalogItem[] {
  const [base] = vectors.searchText;
  const row = published(base?.item);
  return Array.from({ length: rows }, (_unused, index) => ({
    ...row,
    id: `m${String(index)}`,
    searchText: `model ${String(index)}`,
    ...(indexed ? { searchIndexed: true } : {}),
  }));
}

test('only a large list the server indexed is shortlisted, in either picker or the prompt', async () => {
  const large = vectors.largeLibraryRows;
  expect(await shortlisted(library(large, true), 'model')).toEqual(['model']);
  expect(await shortlisted(library(large - 1, true), 'model')).toEqual([]);
  expect(await shortlisted(library(large, false), 'model')).toEqual([]);
  // Host choices outside the catalog are in no index; the catalog rows beside them still are.
  const mixed = [...library(large, true), ...modelPickerChoices([], 'loras', ['None'])];
  expect(await shortlisted(mixed, 'model')).toEqual(['model']);
});

test('the server is asked only about terms its index answers for', async () => {
  const { min, max } = vectors.shortlistTermLength;
  const items = library(vectors.largeLibraryRows, true);
  expect(await shortlisted(items, 'x'.repeat(min - 1))).toEqual([]);
  expect(await shortlisted(items, 'x'.repeat(min))).toEqual(['x'.repeat(min)]);
  expect(await shortlisted(items, 'x'.repeat(max))).toEqual(['x'.repeat(max)]);
  expect(await shortlisted(items, 'x'.repeat(max + 1))).toEqual([]);
  // The longest term is the one shortlisted.
  expect(await shortlisted(items, 'ab ink watercolor')).toEqual(['watercolor']);
});

test('every surface matches terms and folders by the same two rules', () => {
  expect(searchTextMatches('ink brush anima/ink.safetensors', ['ink', 'anima/'])).toBe(true);
  expect(searchTextMatches('ink brush anima/ink.safetensors', ['ink', 'night'])).toBe(false);
  expect(searchTextMatches('anything', [])).toBe(true);
  const [inner, sibling] = modelPickerChoices([], 'loras', [
    'Anima/Portrait/beta.safetensors',
    'Animagine/gamma.safetensors',
  ]);
  if (!inner || !sibling) throw new Error('fixture item missing');
  expect(modelInFolder(inner, 'Anima')).toBe(true);
  expect(modelInFolder(inner, 'Anima/Portrait')).toBe(true);
  expect(modelInFolder(inner, '')).toBe(true);
  // A folder is matched whole: a name that merely starts the same is another folder.
  expect(modelInFolder(sibling, 'Anima')).toBe(false);
  expect(modelMatchesSearch(inner, 'PORTRAIT beta')).toBe(true);
  expect(filterModelChoices([inner, sibling], 'safetensors', 'Anima')).toEqual([inner]);
});
