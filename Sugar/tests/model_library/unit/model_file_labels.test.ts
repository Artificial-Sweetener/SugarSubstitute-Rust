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
/** Prove file labels are the shortest trailing path that tells each model choice apart. */
import {
  modelChoiceName,
  modelFileLabels,
} from '../../../frontend/comfyui/ui/model_library/ModelFileLabels.js';

/** A choice at `value`, shown by `title` and `version`. */
const choice = (value: string, title = 'Model', version = '', relativePath = value) => ({
  value,
  relativePath,
  title,
  version,
});

test('a filename no other choice ends with is its own label', () => {
  expect([...modelFileLabels([choice('SDXL/one.safetensors'), choice('two.safetensors')])]).toEqual(
    [
      ['SDXL/one.safetensors', 'one.safetensors'],
      ['two.safetensors', 'two.safetensors'],
    ],
  );
});

test('shared filenames take as many folders as it takes to differ, in any case', () => {
  const labels = modelFileLabels([
    choice('Realism\\People\\portrait.safetensors'),
    choice('Anime/People/Portrait.safetensors'),
    choice('people/portrait.safetensors'),
  ]);
  expect([...labels.values()]).toEqual([
    'Realism/People/portrait.safetensors',
    'Anime/People/Portrait.safetensors',
    'people/portrait.safetensors',
  ]);
  expect(new Set(labels.values()).size).toBe(3);
});

test('a host-labeled literal that names no file gets no file label', () => {
  expect(modelFileLabels([choice('builtin:default', 'Default', '', '')]).size).toBe(0);
});

test('only a name another choice goes by gets a file label, whatever its case', () => {
  const choices = [
    choice('one.safetensors', 'Shared', 'v1'),
    choice('two.safetensors', 'shared', 'V1'),
    choice('three.safetensors', 'Alone', 'v1'),
  ];
  expect(modelChoiceName(choices[0] ?? choice(''))).toBe('Shared - v1');
  expect([...modelFileLabels(choices).keys()]).toEqual(['one.safetensors', 'two.safetensors']);
});
