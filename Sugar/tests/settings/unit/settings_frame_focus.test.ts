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
import { expect, test } from '@jest/globals';

import { keepFocusInSettingsFrame } from '../../../frontend/comfyui/ui/settings/SettingsFrameFocus.js';

function dialog() {
  const root = document.createElement('div');
  const native = document.createElement('input');
  const shown = document.createElement('button');
  const frame = document.createElement('div');
  const search = document.createElement('input');
  const other = document.createElement('button');
  frame.append(search, other);
  root.append(native, shown, frame);
  document.body.replaceChildren(root);
  return { root, native, shown, frame, search, other };
}

test('focus given to content the frame covers returns to the frame field that held it, or its search', () => {
  const d = dialog();
  const release = keepFocusInSettingsFrame(
    d.root,
    d.frame,
    () => true,
    () => d.search.focus(),
  );
  d.native.focus();
  expect(document.activeElement).toBe(d.search);
  d.other.focus();
  d.native.focus();
  expect(document.activeElement).toBe(d.other);
  release();
  d.native.focus();
  expect(document.activeElement).toBe(d.native);
});

test('focus stays where it went while Comfy’s own panel is shown, and inside the frame', () => {
  const d = dialog();
  const release = keepFocusInSettingsFrame(
    d.root,
    d.frame,
    () => false,
    () => d.search.focus(),
  );
  d.shown.focus();
  expect(document.activeElement).toBe(d.shown);
  d.other.focus();
  expect(document.activeElement).toBe(d.other);
  release();
});
