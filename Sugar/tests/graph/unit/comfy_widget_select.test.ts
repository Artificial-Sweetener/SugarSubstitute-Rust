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
/** Exercise the native DOM forms without importing authored selector constants as expectations. */
import {
  comfySelectFrame,
  findComfySelectTrigger,
} from '../../../frontend/comfyui/ui/core/ComfyWidgetSelect.js';
import { captureComfyWheel } from '../../../frontend/comfyui/ui/core/ComfyWheelCapture.js';

test('preserves the native trigger, nearest marked ancestor and dataset identity', () => {
  const root = document.createElement('section');
  root.innerHTML =
    '<div data-capture-wheel="true"><div data-capture-wheel=""><span data-testid="widget-select-default-trigger-alt"></span><button data-testid="widget-select-default-trigger"></button></div></div>';
  const trigger = findComfySelectTrigger(root);
  expect(trigger).toBe(root.querySelector('button'));
  const frame = comfySelectFrame(trigger);
  expect(frame).toBe(root.firstElementChild?.firstElementChild);
  expect(frame?.dataset.captureWheel).toBe('');
  if (!frame) throw new Error('Native frame was missing');
  captureComfyWheel(frame);
  expect(frame?.getAttribute('data-capture-wheel')).toBe('true');
  expect(findComfySelectTrigger(null)).toBeUndefined();
  expect(findComfySelectTrigger(document.createElement('div'))).toBeNull();
  expect(comfySelectFrame(null)).toBeUndefined();
  expect(comfySelectFrame(document.createElement('button'))).toBeNull();
});
