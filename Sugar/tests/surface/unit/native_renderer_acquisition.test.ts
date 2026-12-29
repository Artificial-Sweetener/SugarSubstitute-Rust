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
/** Prove a presentation can leave while ComfyUI still delivers its renderer. */
import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';
import { NativeRendererAcquisition } from '../../../frontend/comfyui/ui/surface/NativeRendererAcquisition.js';
import type { NativeNodeCardRenderer } from '../../../frontend/comfyui/ui/surface/NativeNodeCardRenderer.js';

const renderer: NativeNodeCardRenderer = {
  mount: () => ({ refresh: () => undefined, unmount: () => undefined }),
  dispose: jest.fn(),
};
beforeEach(() => {
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
});

/** Give back what nobody waits for any more, and keep a late failure from anyone's concern. */
test('hands back a renderer that arrives after its owner left', async () => {
  let deliver: (value: NativeNodeCardRenderer) => void = () => undefined;
  let fail: (reason: Error) => void = () => undefined;
  const discard = jest.fn();
  const acquisition = new NativeRendererAcquisition();
  const delivered = acquisition.acquire(
    () => new Promise<NativeNodeCardRenderer>((resolve) => (deliver = resolve)),
    discard,
  );
  const failed = acquisition.acquire(
    () => new Promise<NativeNodeCardRenderer>((_resolve, reject) => (fail = reject)),
    discard,
  );
  acquisition.cancel();
  deliver(renderer);
  fail(new Error('Comfy discovery retired.'));
  expect(await Promise.all([delivered, failed])).toEqual([null, null]);
  await jest.advanceTimersByTimeAsync(0);
  expect(discard.mock.calls).toEqual([[renderer]]);
  expect(jest.getTimerCount()).toBe(0);
});

/** Free the departing presentation at once, even while ComfyUI has yet to answer. */
test('cancels a presentation that still waits for ComfyUI without disposing a shared renderer', async () => {
  const load = jest.fn(() => new Promise<NativeNodeCardRenderer>(() => undefined));
  const acquisition = new NativeRendererAcquisition();
  const pending = acquisition.acquire(load);
  acquisition.cancel();
  expect(await pending).toBeNull();
  await jest.advanceTimersByTimeAsync(20_000);
  expect(load).toHaveBeenCalledTimes(1);
  expect(jest.getTimerCount()).toBe(0);
  expect(renderer.dispose).not.toHaveBeenCalled();
});

/** Ignore late assets from an obsolete request without invalidating their runtime owner. */
test('ignores a late resolution after a new presentation takes over', async () => {
  let resolve: (value: NativeNodeCardRenderer) => void = () => undefined;
  const delayed = new Promise<NativeNodeCardRenderer>((done) => {
    resolve = done;
  });
  const acquisition = new NativeRendererAcquisition();
  const obsolete = acquisition.acquire(() => delayed);
  expect(await acquisition.acquire(async () => renderer)).toBe(renderer);
  resolve(renderer);
  expect(await obsolete).toBeNull();
  expect(renderer.dispose).not.toHaveBeenCalled();
});

/** Preserve fail-closed handling for actual component incompatibility and programming failures. */
test('propagates non-transport failures immediately without allocating retry timers', async () => {
  const failure = new Error('Unsupported native renderer');
  const acquisition = new NativeRendererAcquisition();
  await expect(
    acquisition.acquire(async () => {
      throw failure;
    }),
  ).rejects.toBe(failure);
  expect(jest.getTimerCount()).toBe(0);
});
