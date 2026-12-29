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
/** Prove that a Cube is selected before Comfy's own node menu opens for it. */
import { jest } from '@jest/globals';
import { NativeRendererCompatibilityError } from '../../../frontend/comfyui/ui/surface/ComfyFrontendModuleGraph.js';
import { ComfyCanvasSelectionStateAdapter } from '../../../frontend/comfyui/ui/surface/ComfyCanvasSelectionStateAdapter.js';
import {
  ComfyCubeMenu,
  loadComfyNodeMenu,
} from '../../../frontend/comfyui/ui/surface/ComfyNodeMenu.js';

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('the node menu of a Cube', () => {
  const cube = { id: 'cube' };
  const event = new MouseEvent('contextmenu');

  test('selects the Cube, then opens the menu, and searches for the opener once', async () => {
    const order: string[] = [];
    const load = jest.fn(async () => () => void order.push('open'));
    const menu = new ComfyCubeMenu({
      select: () => {
        order.push('select');
        return true;
      },
      load,
      logger: { warn: jest.fn() },
    });
    menu.prepare();
    await menu.open(cube, event);
    await menu.open(cube, event);
    expect(order).toEqual(['select', 'open', 'select', 'open']);
    expect(load).toHaveBeenCalledTimes(1);
  });

  test('opens nothing for a Cube Comfy does not select', async () => {
    const open = jest.fn();
    const menu = new ComfyCubeMenu({
      select: () => false,
      load: async () => open,
      logger: { warn: jest.fn() },
    });
    await menu.open(cube, event);
    expect(open).not.toHaveBeenCalled();
  });

  test('reports a missing opener on the right-click that needs it and searches again', async () => {
    const warn = jest.fn();
    const open = jest.fn();
    const load = jest
      .fn<() => Promise<(event: MouseEvent) => void>>()
      .mockRejectedValueOnce(new Error('not found'))
      .mockRejectedValueOnce(new Error('not found'))
      .mockResolvedValue(open);
    const menu = new ComfyCubeMenu({ select: () => true, load, logger: { warn } });
    menu.prepare();
    await settled();
    expect(warn).not.toHaveBeenCalled();
    await menu.open(cube, event);
    expect(warn).toHaveBeenCalledTimes(1);
    await menu.open(cube, event);
    expect(open).toHaveBeenCalledWith(event);
  });
});

describe('selecting a Cube for its menu', () => {
  test('replaces a selection without the Cube and keeps one that has it', () => {
    const other = {};
    const cube = {};
    const selected = new Set<unknown>([other]);
    const selectItems = jest.fn((items: unknown[]) => {
      selected.clear();
      for (const item of items) selected.add(item);
    });
    const selection = new ComfyCanvasSelectionStateAdapter(selected, null, null, selectItems);
    expect(selection.include(cube)).toBe(true);
    expect([...selected]).toEqual([cube]);
    selected.add(other);
    expect(selection.include(cube)).toBe(true);
    expect([...selected]).toEqual([cube, other]);
    expect(selectItems).toHaveBeenCalledTimes(1);
  });

  test('reports a Cube Comfy refuses to select', () => {
    const selection = new ComfyCanvasSelectionStateAdapter(new Set(), null, null, () => undefined);
    expect(selection.include({})).toBe(false);
  });
});

describe("finding Comfy's node menu", () => {
  const assets = 'http://127.0.0.1:8188/assets/';
  const card = `${assets}GraphView-current.js`;
  const owner = `${assets}menuOwner-current.js`;
  const component = (call: string) =>
    [
      'import{b as unrelated}from"./other-current.js";',
      'import{z as select,a as $open}from"./menuOwner-current.js";',
      'handleContextMenu=t=>{t.preventDefault(),t.stopPropagation(),select(t,e.nodeData.id),',
      `${call}};`,
    ].join('');
  const reader = (component: string, menu: string) =>
    jest.fn(async (url: string) => {
      const source = new Map([
        [card, component],
        [owner, menu],
      ]).get(url);
      if (source === undefined) throw new Error(`unexpected read of ${url}`);
      return source;
    });

  test.each([
    [
      '0.29.0',
      '$open(t)',
      'function showNodeOptions(e,t,n){m.show(e)}export{pick as z,showNodeOptions as a};',
      (calls: unknown[][]) =>
        function showNodeOptions(event: unknown, widget: unknown, node: unknown) {
          calls.push([event, widget, node]);
        },
    ],
    [
      '0.50.0',
      '$open(t,{nodeId:e.nodeData.id})',
      'function showNodeOptions(e,t){m.show(e)}export{pick as z,showNodeOptions as a};',
      (calls: unknown[][]) =>
        function showNodeOptions(event: unknown, context: unknown) {
          calls.push([event, context]);
        },
    ],
  ])(
    'follows the card of ComfyUI %s to its menu and opens it for the selection',
    async (_version, call, menu, declared) => {
      const calls: unknown[][] = [];
      const read = reader(component(call), menu);
      const importModule = jest.fn(async () => ({ z: () => undefined, a: declared(calls) }));
      const open = await loadComfyNodeMenu(card, read, importModule);
      const event = new MouseEvent('contextmenu');
      open(event);
      expect(read.mock.calls).toEqual([[card], [owner]]);
      expect(importModule.mock.calls).toEqual([[owner]]);
      expect(calls[0]?.[0]).toBe(event);
      expect(calls[0]?.slice(1).every((value) => value === undefined)).toBe(true);
    },
  );

  test.each([
    ['the card opens its menu another way', 'other.open(t)', 'function showNodeOptions(e,t){}'],
    ['the function is not exported', '$open(t)', 'function showNodeOptions(e,t){}'],
    ['the imported module has another function', '$open(t)', 'function openMenu(e){}'],
  ])('refuses to guess when %s', async (_case, call, menu) => {
    const importModule = jest.fn(async () => ({ a: () => undefined }));
    await expect(
      loadComfyNodeMenu(card, reader(component(call), `${menu}export{other as a};`), importModule),
    ).rejects.toBeInstanceOf(NativeRendererCompatibilityError);
  });
});
