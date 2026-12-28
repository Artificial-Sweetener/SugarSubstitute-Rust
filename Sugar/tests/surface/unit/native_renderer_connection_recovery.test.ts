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
/** Prove cancellable renderer recovery on readiness change while retaining host renderer ownership. */
import { advanceComfyRuntimeReadiness } from '../../../frontend/comfyui/ui/core/ComfyRuntimeReadiness.js';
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

/** Load again for the application ComfyUI presents after a reconnect; the first answer is void. */
test('loads again when ComfyUI reconnects while its native renderer was on its way', async () => {
  const outdated: NativeNodeCardRenderer = { ...renderer, dispose: jest.fn() };
  let deliver: (value: NativeNodeCardRenderer) => void = () => undefined;
  const load = jest
    .fn<() => Promise<NativeNodeCardRenderer>>()
    .mockReturnValueOnce(new Promise((resolve) => (deliver = resolve)))
    .mockRejectedValueOnce(new Error('Comfy discovery retired.'))
    .mockResolvedValue(renderer);
  const discard = jest.fn();
  const recovery = new NativeRendererAcquisition(document);
  const pending = recovery.acquire(async () => {
    const attempt = load();
    if (load.mock.calls.length === 2) advanceComfyRuntimeReadiness(document);
    return attempt;
  }, discard);
  advanceComfyRuntimeReadiness(document);
  deliver(outdated);
  expect(await pending).toBe(renderer);
  expect(load).toHaveBeenCalledTimes(3);
  expect(discard.mock.calls).toEqual([[outdated]]);
  expect(jest.getTimerCount()).toBe(0);
});

/** Free the departing presentation at once, even while ComfyUI has yet to answer. */
test('cancels a presentation that still waits for ComfyUI without disposing a shared renderer', async () => {
  const load = jest.fn(() => new Promise<NativeNodeCardRenderer>(() => undefined));
  const recovery = new NativeRendererAcquisition(document);
  const pending = recovery.acquire(load);
  recovery.cancel();
  expect(await pending).toBeNull();
  advanceComfyRuntimeReadiness(document);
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
  const recovery = new NativeRendererAcquisition(document);
  const obsolete = recovery.acquire(() => delayed);
  expect(await recovery.acquire(async () => renderer)).toBe(renderer);
  resolve(renderer);
  expect(await obsolete).toBeNull();
  expect(renderer.dispose).not.toHaveBeenCalled();
});

/** Preserve fail-closed handling for actual component incompatibility and programming failures. */
test('propagates non-transport failures immediately without allocating retry timers', async () => {
  const failure = new Error('Unsupported native renderer');
  const recovery = new NativeRendererAcquisition(document);
  await expect(
    recovery.acquire(async () => {
      throw failure;
    }),
  ).rejects.toBe(failure);
  expect(jest.getTimerCount()).toBe(0);
});
