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
 * A setting subscription ends when its owner stops it, including a change an older ComfyUI
 * announced before committing the value: that listener runs once the value is stored, and not at
 * all once its row was retired.
 */
import { expect, test } from '@jest/globals';
import { ComfySettingStore } from '../../../frontend/comfyui/ui/settings/workspace/ComfySettingStore.js';

/** ComfyUI's settings with a host that announces a change before or after committing it. */
function comfySettings() {
  const values: Record<string, unknown> = { 'Demo.Value': 0 };
  const events = new EventTarget();
  const announce = (id: string, value: unknown): void => {
    events.dispatchEvent(new CustomEvent(`${id}.change`, { detail: { value } }));
  };
  const app = {
    ui: { settings: Object.assign(events, { addSetting: () => undefined }) },
    extensionManager: {
      setting: {
        settings: {},
        get: (id: string) => values[id],
        set: (id: string, value: unknown) => {
          values[id] = value;
          announce(id, value);
        },
      },
    },
  };
  return {
    app,
    events,
    /** An older host: the change event reaches listeners before the value is stored. */
    announceThenCommit(id: string, value: unknown): void {
      announce(id, value);
      values[id] = value;
    },
  };
}

const settled = (): Promise<void> => new Promise((resolve) => queueMicrotask(resolve));

test('a change announced before its commit reaches the listener once, with the committed value', async () => {
  const host = comfySettings();
  const store = new ComfySettingStore(host.app);
  const seen: unknown[] = [];
  const stop = store.subscribe('Demo.Value', () => seen.push(store.get('Demo.Value')));
  host.announceThenCommit('Demo.Value', 1);
  expect(seen).toEqual([]);
  await settled();
  expect(seen).toEqual([1]);
  stop();
});

test('a subscription stopped between an announcement and its commit hears nothing more', async () => {
  const host = comfySettings();
  const store = new ComfySettingStore(host.app);
  const seen: unknown[] = [];
  const stop = store.subscribe('Demo.Value', () => seen.push(store.get('Demo.Value')));
  host.announceThenCommit('Demo.Value', 1);
  stop();
  await settled();
  host.announceThenCommit('Demo.Value', 2);
  await settled();
  expect(seen).toEqual([]);
});

test('a retired row hears nothing while its replacement hears the next change exactly once', async () => {
  const host = comfySettings();
  const store = new ComfySettingStore(host.app);
  const retired: unknown[] = [];
  const replacement: unknown[] = [];
  const stopRetired = store.subscribe('Demo.Value', () => retired.push(store.get('Demo.Value')));
  host.announceThenCommit('Demo.Value', 1);
  stopRetired();
  const stopReplacement = store.subscribe('Demo.Value', () =>
    replacement.push(store.get('Demo.Value')),
  );
  await settled();
  await store.set('Demo.Value', 2);
  expect(retired).toEqual([]);
  expect(replacement).toEqual([2]);
  stopReplacement();
});
