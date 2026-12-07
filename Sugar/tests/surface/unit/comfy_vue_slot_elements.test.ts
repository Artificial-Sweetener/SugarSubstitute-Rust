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
/** Compare the host's slot markers and the narrower first-row discovery contract. */
import {
  containsComfySlot,
  findComfySlotLabel,
  readComfySlotRow,
} from '../../../frontend/comfyui/ui/core/ComfyVueSlotElements.js';

test('preserves native slot hit targets and reads the first matching row again after replacement', () => {
  const body = document.createElement('main');
  body.innerHTML =
    '<i class="lg-slot"></i><div data-slot-index="0"></div><section><b class="lg-slot lg-slot--output"></b><b class="lg-slot lg-slot--input"></b><b class="lg-slot lg-slot--output"></b></section><aside><em class="lg-slot lg-slot--input"></em></aside>';
  const [direct, indexed, first, next] = [...body.children];
  expect(readComfySlotRow(body)).toEqual({
    row: first,
    inputSlots: [first.children[1]],
    outputSlots: [first.children[0], first.children[2]],
  });
  first.remove();
  expect(readComfySlotRow(body)).toEqual({
    row: next,
    inputSlots: [next.firstElementChild],
    outputSlots: [],
  });
  next.remove();
  expect(readComfySlotRow(body)).toBeNull();
  const root = document.createElement('div');
  for (const marker of [direct, indexed]) {
    if (!(marker instanceof HTMLElement)) throw new Error('Missing fixture element');
    root.replaceChildren(marker);
    expect(containsComfySlot(marker)).toBe(true);
    expect(containsComfySlot(root)).toBe(true);
  }
  root.innerHTML = '<span data-testid="slot-connection-dot"></span>';
  expect(containsComfySlot(root)).toBe(true);
  root.innerHTML = '<span data-testid="slot-connection-dot-extra" class="lg-slot-extra"></span>';
  expect(containsComfySlot(root)).toBe(false);
});

test.each([
  ['slot text class', '<span class="text-node-component-slot-text">IMAGE</span>'],
  ['editable text label', '<div class="editable-text"><span>IMAGE</span></div>'],
  ['slot label part', '<span data-part="slot-label">IMAGE</span>'],
])('finds the socket name drawn as a %s', (_form, markup) => {
  const slot = document.createElement('div');
  slot.className = 'lg-slot lg-slot--input';
  slot.innerHTML = '<span data-testid="slot-connection-dot"></span>' + markup;
  expect(findComfySlotLabel(slot)?.textContent).toBe('IMAGE');
});

test('ignores the input that edits a socket name marked as the slot label part', () => {
  const slot = document.createElement('div');
  slot.innerHTML = '<input data-part="slot-label" value="IMAGE">';
  expect(findComfySlotLabel(slot)).toBeNull();
});
