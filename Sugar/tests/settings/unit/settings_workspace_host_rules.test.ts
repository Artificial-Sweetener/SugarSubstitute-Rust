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
/** The classes of Comfy's settings dialog the workspace stylesheet anchors on. */
import { expect, test } from '@jest/globals';
import { settingsWorkspaceCss } from '../../../frontend/comfyui/ui/settings/workspace/SettingsWorkspaceStyles.js';

const ROW = '[data-setting-id="SugarCubes.Settings"]';
const PANEL = '[data-sc-sw-host][data-sc-sw-panel]';

test('the workspace row fills Comfy’s settings group and a native panel keeps the workspace’s columns', () => {
  const css = settingsWorkspaceCss.replace(/\s+/g, ' ');
  // In plain ComfyUI the group heading and the row label give way to the workspace.
  expect(css).toContain(
    `.setting-group > h3:has(~ ${ROW}, ~ * ${ROW}), ${ROW} .form-label { display:none; }`,
  );
  expect(css).toContain(
    `${ROW} .form-input { flex:1 1 auto; justify-content:stretch; min-width:0; }`,
  );
  expect(css).toContain(`${ROW} .form-input > * { flex:1 1 auto; min-width:0; }`);
  // In the frame a native panel sits under the workspace toolbar and beside its navigation.
  expect(css).toContain(
    `${PANEL} > .grid { padding-top:44px; box-sizing:border-box; grid-template-columns:280px minmax(0,1fr) !important; }`,
  );
  expect(css).toContain(`${PANEL} > .grid > nav { visibility:hidden; }`);
  expect(css).toContain(`${PANEL} > .grid > div > header > button:last-child { display:none; }`);
});

test('the settings window keeps its size when Comfy bounds the dialog and sizes the panel inside it', () => {
  const style = document.createElement('style');
  // Comfy 1.62 caps the dialog's height and gives the panel within it a size of its own.
  style.textContent = `.max-h-cap { max-height:85vh; } .own-size { width:90vw; height:80vh; max-width:1400px; }
    ${settingsWorkspaceCss}`;
  document.head.append(style);
  document.body.innerHTML =
    '<div role="dialog" class="max-h-cap"><div class="own-size" data-sc-sw-host></div></div>';
  const host = document.querySelector('[data-sc-sw-host]');
  if (!host?.parentElement) throw new Error('Missing settings window');
  expect(getComputedStyle(host.parentElement).maxHeight).toBe('none');
  expect(getComputedStyle(host).height).toBe('100%');
  expect(getComputedStyle(host).width).toBe('100%');
  style.remove();
  document.body.replaceChildren();
});
