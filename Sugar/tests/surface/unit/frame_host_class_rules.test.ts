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
/** The Comfy classes the Substitute frame's stylesheets anchor on, and what each rule does. */
import { expect, test } from '@jest/globals';
import { substituteFrameCss } from '../../../frontend/comfyui/ui/surface/frame/SubstituteFrameStyles.js';
import { substituteToolbarCss } from '../../../frontend/comfyui/ui/surface/frame/SubstituteToolbarStyles.js';

const FRAME = ':root[data-sc-substitute-frame]';

test('the frame toolbar holds Comfy’s action bar in its row and hides the drag handle', () => {
  const css = substituteToolbarCss.replace(/\s+/g, ' ');
  const docked = `${FRAME} [data-sc-substitute-toolbar] .actionbar`;
  expect(css).toContain(`${docked} { position:static!important; transform:none!important;`);
  expect(css).toContain(`${docked} .drag-handle { display:none!important; }`);
  // Outside the frame the action bar keeps Comfy's own placement and its handle.
  expect(css.match(/\.actionbar(?![\w-])/g)).toHaveLength(2);
  expect(css.match(/\.drag-handle/g)).toHaveLength(1);
});

test('the frame hides Comfy’s side toolbar under both names the host has given it', () => {
  const css = substituteFrameCss.replace(/\s+/g, ' ');
  expect(css).toContain(
    `${FRAME} :is(.side-toolbar-container,.side-tool-bar-container) { display:none !important; }`,
  );
  expect(css.match(/\.side-tool-?bar-container/g)).toHaveLength(2);
});
