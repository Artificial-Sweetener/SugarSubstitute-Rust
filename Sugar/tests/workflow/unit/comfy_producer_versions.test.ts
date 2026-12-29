/** @jest-environment node */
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
/** Keep ComfyUI out of a save that needs nothing from it. */
import { ComfyProducerVersions } from '../../../frontend/comfyui/ui/workflow/infrastructure/ComfyProducerVersions.js';
import type { AboutInformation } from '../../../frontend/comfyui/ui/settings/AboutInformation.js';

test('ComfyUI is asked for the SugarCubes version until it answered once', async () => {
  let version = 'Unavailable';
  let asked = 0;
  const versions = new ComfyProducerVersions(() => '1.47.11', {
    load: async () => {
      asked += 1;
      const own = { name: 'SugarCubes', description: '', author: '', version, url: '' };
      return { components: [own], warnings: [] } satisfies AboutInformation;
    },
  });
  expect(await versions.read()).toEqual({ frontend: '1.47.11', sugarcubes: 'Unavailable' });
  version = '0.39.1';
  expect(await versions.read()).toEqual({ frontend: '1.47.11', sugarcubes: '0.39.1' });
  expect(await versions.read()).toEqual({ frontend: '1.47.11', sugarcubes: '0.39.1' });
  expect(asked).toBe(2);
});

test('a page that names no frontend version still produces a checkpoint', async () => {
  const versions = new ComfyProducerVersions(() => undefined, {
    load: async () => ({ components: [], warnings: [] }),
  });
  expect(await versions.read()).toEqual({ frontend: 'Unavailable', sugarcubes: 'Unavailable' });
});
