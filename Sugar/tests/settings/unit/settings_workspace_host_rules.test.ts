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
