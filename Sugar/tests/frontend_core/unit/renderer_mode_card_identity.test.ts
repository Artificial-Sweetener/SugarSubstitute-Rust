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
import { resolveComfyRendererMode } from '../../../frontend/comfyui/ui/core/ComfyRendererMode.js';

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
