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
/** Preserve the native getter timing and fallback rules of each socket-name consumer. */
import {
  comfyLeafInputName,
  comfyPromptRoleInputText,
  comfyProximitySocketName,
} from '../../../frontend/comfyui/ui/graph/ComfySocketName.js';

test('socket names preserve eager leaf reads, lazy proximity labels and nullish prompt role fallback', () => {
  const reads: string[] = [];
  const slot = {
    get name() {
      reads.push('name');
      return '  primary  ';
    },
    get label(): string {
      reads.push('label');
      throw new Error('unavailable caption');
    },
  };
  expect(comfyProximitySocketName(slot, 3, 'output')).toBe('primary');
  expect(comfyPromptRoleInputText(slot)).toBe('  primary  ');
  expect(() => comfyLeafInputName(slot, 3)).toThrow('unavailable caption');
  expect(reads).toEqual(['name', 'name', 'name', 'label']);
  const blank = { name: '', label: ' negative ' };
  expect(comfyPromptRoleInputText(blank)).toBe('');
  expect(comfyPromptRoleInputText({ label: blank.label })).toBe(' negative ');
  expect(comfyLeafInputName(blank, 3)).toBe('negative');
  expect(comfyProximitySocketName(blank, 3, 'input')).toBe('negative');
  expect(comfyLeafInputName({}, 3)).toBe('input.3');
  expect(comfyProximitySocketName({}, 2, 'output')).toBe('output.2');
});
