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
/** Saved cards activate Comfy documents independently of thumbnail availability. */
import { jest } from '@jest/globals';
import { ComfyWorkflowLibrary } from '../../../frontend/comfyui/ui/core/ComfyWorkflowOpening.js';
import { WorkflowStartPage } from '../../../frontend/comfyui/ui/surface/WorkflowStartPage.js';

const path = 'workflows/Folder/Bird.json';
function host() {
  const saved = {
    path,
    isLoaded: false,
    isPersisted: true,
    content: '{"nodes":[]}',
    load: jest.fn(async () => undefined),
  };
  const scratch = { path: 'workflows/Bird.json', isTemporary: true, isPersisted: false };
  const store = {
    workflows: [scratch, saved, { path: 'subgraphs/Bird.json', isPersisted: true }],
    activeWorkflow: scratch as unknown,
  };
  const loadGraphData = jest.fn(
    async (_graph: unknown, _clean: boolean, _restore: boolean, tab: unknown) => {
      store.activeWorkflow = tab;
    },
  );
  const library = new ComfyWorkflowLibrary({
    extensionManager: { workflow: store },
    loadGraphData,
  });
  return { library, store, saved, loadGraphData };
}

test('opens the exact saved file once, ignoring temporary workflows and subgraphs', async () => {
  const { library, saved, loadGraphData } = host();
  expect(library.paths()).toEqual([path]);
  await library.open(path);
  await library.open(path);
  expect(saved.load).toHaveBeenCalledTimes(1);
  expect(loadGraphData).toHaveBeenCalledTimes(1);
  expect(loadGraphData).toHaveBeenCalledWith({ nodes: [] }, true, true, saved);
});
test('refuses an inventory replacement during asynchronous loading', async () => {
  const { library, store, loadGraphData } = host();
  const opening = library.open(path);
  store.workflows = [];
  await expect(opening).rejects.toThrow('changed');
  expect(loadGraphData).not.toHaveBeenCalled();
});
test('search and activation work for a failed preview and a file without a result', async () => {
  const other = 'workflows/Sea/Bird.json';
  const open = jest.fn(async (_path: string) => undefined);
  const page = new WorkflowStartPage(
    document,
    { paths: () => [path, other], open },
    {
      read: async () => new Map([[path, { type: 'output', filename: 'a & b.png', subfolder: '' }]]),
    },
  );
  page.show();
  await Promise.resolve();
  const cards = document.querySelectorAll<HTMLButtonElement>('.sc-start-grid button');
  expect(cards).toHaveLength(2);
  const image = cards[0]?.querySelector('img');
  expect(image?.getAttribute('src')).toContain('filename=a+%26+b.png');
  image?.dispatchEvent(new Event('error'));
  expect(cards[0]?.textContent).toContain('Preview unavailable');
  expect(cards[1]?.textContent).toContain('No preview');
  cards[0]?.click();
  await Promise.resolve();
  expect(open).toHaveBeenCalledWith(path);
  page.show();
  const search = document.querySelector<HTMLInputElement>('.sc-workflow-start input');
  if (!search) throw new Error('Missing workflow search');
  search.value = 'sea';
  search.dispatchEvent(new Event('input'));
  expect(document.querySelectorAll('.sc-start-grid button')).toHaveLength(1);
  search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
  expect(open).toHaveBeenLastCalledWith(other);
  page.dispose();
});

test('reopening refreshes media overwritten at the same output path', async () => {
  const now = jest.spyOn(Date, 'now').mockReturnValue(100);
  const page = new WorkflowStartPage(
    document,
    { paths: () => [path], open: async () => undefined },
    {
      read: async () =>
        new Map([[path, { type: 'output', filename: 'constant.png', subfolder: '' }]]),
    },
  );
  try {
    page.show();
    await Promise.resolve();
    const image = () => document.querySelector<HTMLImageElement>('.sc-start-grid img')?.src;
    expect(image()).toContain('revision=100');
    now.mockReturnValue(200);
    page.show();
    await Promise.resolve();
    expect(image()).toContain('revision=200');
  } finally {
    page.dispose();
    now.mockRestore();
  }
});

test('only the latest library request can activate after overlapping reads', async () => {
  const { library, store, saved, loadGraphData } = host();
  const other = {
    ...saved,
    path: 'workflows/Another/Bird.json',
    load: jest.fn(async () => undefined),
  };
  store.workflows.push(other);
  const first = library.open(path);
  const last = library.open(other.path);
  await expect(first).rejects.toThrow('selection changed');
  await last;
  expect(store.activeWorkflow).toBe(other);
  expect(loadGraphData).toHaveBeenCalledTimes(1);
  store.workflows.push({ ...saved });
  await expect(library.open(path)).rejects.toThrow('no longer available');
  expect(saved.load).toHaveBeenCalledTimes(1);
});
