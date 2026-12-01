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
 * @jest-environment jsdom
 */
import { expect, test } from '@jest/globals';
import {
  createComfyRendererModeChangeSource,
  resolveComfyRendererMode,
} from '../../../frontend/comfyui/ui/core/ComfyRendererMode.js';

test('native card identity distinguishes the Vue renderer during legacy and mounted transitions', () => {
  const host = document.implementation.createHTMLDocument();
  host.body.innerHTML = '<div data-node-id="7"></div><div class="lg-node"></div>';
  expect(resolveComfyRendererMode({}, {}, host)).toBe('litegraph');
  expect(resolveComfyRendererMode({}, { vueNodesMode: true }, host)).toBe('vue');
  const mounted = host.querySelector('.lg-node');
  mounted?.setAttribute('data-node-id', '7');
  expect(resolveComfyRendererMode({}, {}, host)).toBe('vue');
  const nativeSetting = { ui: { settings: { getSettingValue: () => false } } };
  expect(resolveComfyRendererMode(nativeSetting, { vueNodesMode: true }, host)).toBe('litegraph');
  mounted?.remove();
  expect(resolveComfyRendererMode({}, {}, host)).toBe('litegraph');
});

test('renderer settings validate the host records and call the current registry with its receiver', () => {
  const calls: string[] = [];
  const current = {
    getSettingValue(this: unknown, id: string) {
      expect(this).toBe(current);
      calls.push(id);
      return false;
    },
  };
  const ui = {
    get settings() {
      calls.push('settings');
      return calls.filter((call) => call === 'settings').length === 1 ? {} : current;
    },
  };
  const app = {
    get ui() {
      calls.push('ui');
      return calls.length === 1 ? {} : ui;
    },
  };
  expect(resolveComfyRendererMode(app, { vueNodesMode: true }, null)).toBe('litegraph');
  expect(calls).toEqual(['ui', 'ui', 'settings', 'settings', 'Comfy.VueNodes.Enabled']);
});

test('renderer changes observe the committed setting once and disposal cancels pending delivery', async () => {
  const settings = new EventTarget();
  const source = createComfyRendererModeChangeSource({ ui: { settings } });
  let value = false;
  const observed: boolean[] = [];
  const unsubscribe = source.subscribe(() => observed.push(value));
  const notify = () => settings.dispatchEvent(new Event('Comfy.VueNodes.Enabled.change'));
  notify();
  notify();
  expect(observed).toEqual([]);
  value = true;
  await Promise.resolve();
  expect(observed).toEqual([true]);
  notify();
  unsubscribe();
  value = false;
  notify();
  await Promise.resolve();
  expect(observed).toEqual([true]);
});
