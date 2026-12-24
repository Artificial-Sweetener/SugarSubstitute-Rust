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
/** Prove Comfy's file view is addressed and recognized at the origin root only. */
import { expect, test } from '@jest/globals';
import {
  comfyFileViewPath,
  comfyFileViewUrl,
  isComfyFileViewPath,
} from '../../../frontend/comfyui/ui/core/ComfyFileView.js';

test.each([
  'http://127.0.0.1:8188/',
  'http://127.0.0.1:8188/?sc-panel-host=x#workflow',
  'http://127.0.0.1:8188/studio/',
  'http://127.0.0.1:8188/studio/index.html',
])('the file view of %s is the root route of its origin', (base) => {
  expect(comfyFileViewUrl(base).href).toBe('http://127.0.0.1:8188/view');
});

test('a file address keeps its fields in order under the form its caller names', () => {
  const fields = { filename: 'a b&c.png', subfolder: '', type: 'output' };
  expect(comfyFileViewPath(fields)).toBe('/view?filename=a+b%26c.png&subfolder=&type=output');
  expect(comfyFileViewPath(new URLSearchParams(fields), 'api')).toBe(
    '/api/view?filename=a+b%26c.png&subfolder=&type=output',
  );
});

test('only the exact root paths are the file view; a prefixed or longer path never is', () => {
  expect(isComfyFileViewPath('/view', 'root')).toBe(true);
  expect(isComfyFileViewPath('/view', 'both')).toBe(true);
  expect(isComfyFileViewPath('/api/view', 'both')).toBe(true);
  expect(isComfyFileViewPath('/api/view', 'root')).toBe(false);
  for (const path of [
    '/studio/view',
    '/studio/api/view',
    '/view/',
    '/api/view/',
    '/view/1.png',
    '/VIEW',
    'view',
    '//view',
    '',
  ])
    for (const accepted of ['root', 'both'] as const)
      expect([path, isComfyFileViewPath(path, accepted)]).toEqual([path, false]);
});
