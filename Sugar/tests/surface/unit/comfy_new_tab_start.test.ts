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
/** Prove the frame opens new tabs on the canvas where ComfyUI offers a start screen over them. */
import { afterEach, expect, test } from '@jest/globals';
import { declineComfyStartScreen } from '../../../frontend/comfyui/ui/surface/frame/ComfyNewTabStart.js';

interface Action {
  name: string;
  args: unknown[];
  after(then: () => void): void;
}
type Plugin = (created: { store: object }) => void;

/** ComfyUI's start store and the Pinia that creates it on first use, as frontend 1.62 has them. */
function comfy() {
  const stores = new Map<string, object>();
  const plugins: Plugin[] = [];
  const offered = new Set<unknown>();
  const shown: unknown[] = [];
  const listeners = new Set<(action: Action) => void>();
  const mount = document.body.appendChild(document.createElement('div'));
  mount.id = 'vue-app';
  const pinia = { _s: stores, use: (plugin: Plugin) => plugins.push(plugin) };
  Object.assign(mount, {
    __vue_app__: { config: { globalProperties: { $pinia: pinia } } },
  });
  const store = {
    $id: 'newTabStart',
    offer: (tab: unknown) => {
      const after: (() => void)[] = [];
      for (const listener of listeners)
        listener({ name: 'offer', args: [tab], after: (then) => after.push(then) });
      offered.add(tab);
      for (const then of after) then();
      if (offered.has(tab)) shown.push(tab);
    },
    dismiss: (tab: unknown) => void offered.delete(tab),
    $onAction: (listener: (action: Action) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const create = (created: { $id: string }): void => {
    stores.set(created.$id, created);
    for (const plugin of plugins) plugin({ store: created });
  };
  return { store, offered, shown, create, listeners };
}

afterEach(() => document.body.replaceChildren());

test('a tab offered the start screen opens on the canvas, and gets it back without the frame', () => {
  const host = comfy();
  host.create(host.store);
  const before = {};
  host.store.offer(before);
  expect(host.shown).toEqual([before]);

  const stop = declineComfyStartScreen(document, () => [before]);
  expect(host.offered.size).toBe(0);
  host.store.offer({});
  expect(host.offered.size).toBe(0);
  expect(host.shown).toHaveLength(1);

  stop();
  expect(host.listeners.size).toBe(0);
  host.store.offer(before);
  expect(host.shown).toHaveLength(2);
});

test('the store ComfyUI creates after the frame mounted is followed from its first offer', () => {
  const host = comfy();
  const stop = declineComfyStartScreen(document, () => []);
  host.create({ $id: 'workspace' });
  host.create(host.store);
  host.store.offer({});
  expect(host.shown).toEqual([]);
  stop();
});

test('a frame released before the store exists never takes it up', () => {
  const host = comfy();
  declineComfyStartScreen(document, () => [])();
  host.create(host.store);
  expect(host.listeners.size).toBe(0);
});
