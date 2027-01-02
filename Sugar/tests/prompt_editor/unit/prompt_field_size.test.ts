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
/** Exercise automatic, manual and cancelled field sizing without graph callbacks. */
import { expect, jest, test } from '@jest/globals';
import { PromptFieldSize } from '../../../frontend/comfyui/ui/prompt_editor/runtime/PromptFieldSize.js';

/** Simulate a projected editor at half scale with a live allocation callback. */
function fixture(memory?: ConstructorParameters<typeof PromptFieldSize>[3]) {
  const field = document.createElement('div');
  const layout = jest.fn<(height: number) => void>();
  const sizing = new PromptFieldSize(field, layout, 'Positive', memory);
  const handle = field.querySelector<HTMLElement>('[role=separator]')!;
  Object.defineProperty(handle, 'setPointerCapture', { value: jest.fn() });
  const bounds = field.getBoundingClientRect();
  jest
    .spyOn(field, 'getBoundingClientRect')
    .mockImplementation(() =>
      Object.assign(bounds, { height: parseFloat(field.style.height) / 2 }),
    );
  const send = (name: string, y: number, id = 42) => {
    const event = new MouseEvent(name, { clientY: y, cancelable: true, bubbles: true });
    Object.defineProperty(event, 'pointerId', { value: id });
    handle.dispatchEvent(event);
  };
  return { field, layout, sizing, handle, send };
}

test('a manual size survives content measurement and resets to the latest automatic allocation', () => {
  const { field, layout, sizing, handle, send } = fixture();
  sizing.measure(15);
  sizing.measure(18);
  expect(layout.mock.calls).toEqual([[128]]);
  send('pointerdown', 30);
  send('pointermove', 150);
  send('lostpointercapture', 150);
  send('pointermove', 170);
  sizing.measure(246.2);
  expect(field.style.height).toBe('368px');
  expect(layout.mock.calls).toEqual([[128], [368]]);
  handle.dispatchEvent(new MouseEvent('dblclick'));
  expect(field.style.height).toBe('247px');
  sizing.measure(800);
  expect(layout).toHaveBeenLastCalledWith(320);
});

test('only the captured pointer changes the allocation and cancellation restores automatic sizing', () => {
  const { field, sizing, send } = fixture();
  sizing.measure(218);
  send('pointerdown', 90);
  send('pointermove', 130, 8);
  expect(field.style.height).toBe('218px');
  send('pointermove', 8);
  expect(field.style.height).toBe('128px');
  sizing.measure(285);
  send('pointercancel', 8);
  expect(field.style.height).toBe('285px');
  sizing.measure(210);
  expect(field.style.height).toBe('210px');
});

test('keyboard sizing belongs to this field and follows the current prompt name', () => {
  const { sizing, handle, field } = fixture();
  sizing.measure(162);
  sizing.setLabel('Negative');
  expect(handle.getAttribute('aria-label')).toBe('Resize Negative');
  const press = (key: string) =>
    handle.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey: true, cancelable: true }));
  expect(press('ArrowDown')).toBe(false);
  expect(handle.getAttribute('aria-valuenow')).toBe('163');
  expect(press('Tab')).toBe(true);
  sizing.measure(180);
  press('Home');
  expect(field.style.height).toBe('180px');
});

test('restore before layout, record only the released drag, and forget a manual size equal to auto-fit', () => {
  const record = jest.fn();
  const stop = jest.fn();
  const { field, sizing, send, handle } = fixture({
    read: () => 180,
    record,
    subscribe: () => stop,
  });
  expect(field.style.height).toBe('180px');
  sizing.measure(280);
  send('pointerdown', 10);
  send('pointermove', 20);
  send('pointermove', 60);
  expect(record).not.toHaveBeenCalled();
  send('lostpointercapture', 60);
  expect(record.mock.calls).toEqual([[280]]);
  send('pointerdown', 60);
  send('pointermove', 90);
  send('pointercancel', 90);
  send('lostpointercapture', 90);
  expect(record).toHaveBeenCalledTimes(1);
  expect(field.style.height).toBe('280px');
  handle.dispatchEvent(new MouseEvent('dblclick'));
  expect(record.mock.calls).toEqual([[280], [null]]);
  sizing.measure(190);
  expect(field.style.height).toBe('190px');
  sizing.dispose();
  expect(stop).toHaveBeenCalledTimes(1);
});

test('only the row holding the resize handle suppresses the native handle across remounts', () => {
  const { field, sizing } = fixture();
  const a = document.createElement('div');
  const b = document.createElement('div');
  a.dataset.testid = b.dataset.testid = 'node-widget';
  a.append(field);
  sizing.placed();
  expect(a.hasAttribute('data-sc-prompt-resizable')).toBe(true);
  b.append(field);
  sizing.placed();
  expect(a.hasAttribute('data-sc-prompt-resizable')).toBe(false);
  expect(b.hasAttribute('data-sc-prompt-resizable')).toBe(true);
  sizing.dispose();
  expect(b.hasAttribute('data-sc-prompt-resizable')).toBe(false);
});
