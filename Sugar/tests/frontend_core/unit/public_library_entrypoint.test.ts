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
/** Preserve the public library entrypoint through the current Cube cart. */
import { expect, jest, test } from '@jest/globals';
import { createPublicApi } from '../../../frontend/comfyui/ui/index.js';
import { SugarCubesUI } from '../../../frontend/comfyui/ui/SugarCubesUI.js';

test('delegates openLibrary to the supplied cart without constructing an old browser', () => {
  const ui = new SugarCubesUI();
  const openCart = jest.fn();
  const api = createPublicApi(ui, { openLibrary: openCart });
  api.openLibrary();
  expect(openCart).toHaveBeenCalledTimes(1);
  expect(Object.hasOwn(ui, 'cubeBrowser')).toBe(false);
  expect(Object.hasOwn(ui.overlayManager, 'placement')).toBe(false);
  expect(document.querySelector('.sugarcubes-browser')).toBeNull();
  ui.dispose();
});

test('desktop configuration and read-only receipt delegate to the same presentation owner', () => {
  const ui = new SugarCubesUI();
  const receipt = {
    schemaVersion: 1 as const,
    captionWidth: 138 as const,
    titlebarHeight: 34 as const,
    darkTheme: true,
    mounted: false,
  };
  const configure = jest.fn(() => receipt);
  const read = jest.fn(() => receipt);
  const api = createPublicApi(ui, {
    openLibrary: () => undefined,
    desktopFrame: { configureDesktopFrame: configure, readDesktopFrame: read },
  });
  const input = { ...receipt };
  expect(api.configureDesktopFrame?.(input)).toBe(receipt);
  expect(configure).toHaveBeenCalledWith(input);
  expect(api.readDesktopFrame?.()).toBe(receipt);
  expect(read).toHaveBeenCalledTimes(1);
  expect(configure).toHaveBeenCalledTimes(1);
  ui.dispose();
});

/** Give each setup test its own native prototype so leases cannot cross tests. */
function groupHost() {
  class Group {
    [key: string]: unknown;
    title = '';
    serialize() {
      return {};
    }
    configure() {}
  }
  const options = {
    adapterOptions: {
      liteGraph: {
        LGraphGroup: Group,
        NODE_SLOT_HEIGHT: 20,
        NODE_TITLE_HEIGHT: 30,
        INPUT: 1,
        OUTPUT: 2,
        createNode: () => null,
        registerNodeType: jest.fn(),
      },
    },
  };
  return { Group, options };
}

test('the desktop probe sees only a completed, live UI even across setup retry', async () => {
  const { options } = groupHost();
  const ui = new SugarCubesUI(options);
  const status = {
    response: { ok: true },
    data: { workflowNodePack: { cnrId: 'sugarcubes', version: '1' } },
  };
  jest.spyOn(ui.api, 'getStatus').mockResolvedValue(status);
  jest.spyOn(ui.modelSuggestions, 'setup').mockResolvedValue(undefined);
  jest.spyOn(ui.libraryCatalog, 'refresh').mockResolvedValue([]);
  jest.spyOn(ui.flavorService, 'setup').mockResolvedValue(undefined);
  jest.spyOn(ui.rendererGeometry, 'setup').mockImplementation(() => {});
  const overlay = jest
    .spyOn(ui.overlayManager, 'setup')
    .mockImplementationOnce(() => {
      throw new Error('overlay unavailable');
    })
    .mockImplementation(() => {
      expect(ui._setupDone).toBe(false);
    });
  try {
    expect(ui._setupDone).toBe(false);
    await expect(ui.setup()).rejects.toThrow('overlay unavailable');
    expect(ui._setupDone).toBe(false);
    const retry = ui.setup();
    expect(ui._setupDone).toBe(false);
    expect(ui.setup()).toBe(retry);
    await retry;
    expect(ui._setupDone).toBe(true);
    await ui.setup();
    expect(overlay).toHaveBeenCalledTimes(2);
  } finally {
    ui.dispose();
  }
  expect(ui._setupDone).toBe(false);
  await expect(ui.setup()).rejects.toThrow('disposed');
});

test('disposing while metadata is pending never enables the desktop frame', async () => {
  const { options } = groupHost();
  const ui = new SugarCubesUI(options);
  jest.spyOn(ui.api, 'getStatus').mockResolvedValue({ response: { ok: true }, data: {} });
  const pending = ui.setup();
  ui.dispose();
  await pending;
  expect(ui._setupDone).toBe(false);
});

test('failed setup releases native group methods and preserves another UI lease', async () => {
  const { Group, options } = groupHost();
  const prototype = Group.prototype;
  const original = [prototype.configure, prototype.serialize];
  const one = new SugarCubesUI(options);
  const two = new SugarCubesUI(options);
  const cause = new Error('metadata unavailable');
  jest.spyOn(one.api, 'getStatus').mockRejectedValue(cause);
  jest.spyOn(two.api, 'getStatus').mockRejectedValue(cause);
  const a = one.setup();
  const installed = [prototype.configure, prototype.serialize];
  expect(installed[0]).not.toBe(original[0]);
  expect(installed[1]).not.toBe(original[1]);
  const b = two.setup();
  one.dispose();
  expect([prototype.configure, prototype.serialize]).toEqual(installed);
  await expect(Promise.allSettled([a, b])).resolves.toEqual([
    { status: 'rejected', reason: cause },
    { status: 'rejected', reason: cause },
  ]);
  expect([prototype.configure, prototype.serialize]).toEqual(original);
  await expect(two.setup()).rejects.toBe(cause);
  expect([prototype.configure, prototype.serialize]).toEqual(original);
  two.dispose();
});
