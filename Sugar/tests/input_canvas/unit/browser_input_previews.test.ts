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
/** An input card keeps loading while ComfyUI is away and shows its picture when it is back. */
import { expect, jest, test } from '@jest/globals';
import { MemoryBudgetRegistry } from '../../../frontend/comfyui/ui/core/memory/MemoryBudgetRegistry.js';
import { UndeliveredRequestError } from '../../../frontend/comfyui/ui/core/RequestDelivery.js';
import type { InputRasterPort } from '../../../frontend/comfyui/ui/input_canvas/application/InputRasterPort.js';
import { BrowserInputPreviews } from '../../../frontend/comfyui/ui/input_canvas/infrastructure/BrowserInputPreviews.js';
import { BrowserInputRasters } from '../../../frontend/comfyui/ui/input_canvas/infrastructure/BrowserInputRasters.js';
import { encodeCanvasRaster } from '../../../frontend/comfyui/ui/core/embedded/CanvasRuntime.js';

const settings = { kind: 'image', classType: 'LoadImage', field: 'image', inputs: {} } as const;

function previews(load: InputRasterPort['load'], retired = new AbortController()) {
  const owner = new BrowserInputPreviews(
    () => Promise.reject(new Error('Nothing is staged here.')),
    { load },
    new MemoryBudgetRegistry(),
    retired.signal,
  );
  return { owner, retired };
}

test('asks again for a picture ComfyUI did not deliver until it does', async () => {
  jest.useFakeTimers();
  try {
    const pixels = encodeCanvasRaster(1, 1, 'rgba8', new Uint8Array(4));
    const load = jest
      .fn<InputRasterPort['load']>()
      .mockRejectedValueOnce(new UndeliveredRequestError())
      .mockRejectedValueOnce(new UndeliveredRequestError())
      .mockResolvedValue(pixels);
    const picture = previews(load).owner.load('input.png', settings, 256);
    await jest.advanceTimersByTimeAsync(60_000);
    await expect(picture).resolves.toBe(pixels);
    expect(load).toHaveBeenCalledTimes(3);
  } finally {
    jest.useRealTimers();
  }
});

test('reports an answer that names a broken picture instead of asking again', async () => {
  const load = jest.fn<InputRasterPort['load']>().mockRejectedValue(new Error('Not an image.'));
  await expect(previews(load).owner.load('broken.png', settings, 256)).rejects.toThrow(
    'Not an image.',
  );
  expect(load).toHaveBeenCalledTimes(1);
});

test('stops asking when the page goes away', async () => {
  const load = jest.fn<InputRasterPort['load']>().mockRejectedValue(new UndeliveredRequestError());
  const { owner, retired } = previews(load);
  const picture = owner.load('input.png', settings, 256);
  const ended = expect(picture).rejects.toBeInstanceOf(UndeliveredRequestError);
  await Promise.resolve();
  retired.abort();
  await ended;
});

test('tells a request without an answer from an answer that is wrong', async () => {
  const refused = new TypeError('Failed to fetch');
  const away = new BrowserInputRasters(document, () => Promise.reject(refused));
  await expect(away.load('input.png', settings, 256)).rejects.toMatchObject({
    name: 'UndeliveredRequestError',
    cause: refused,
  });
  const wrong = new BrowserInputRasters(document, () =>
    Promise.resolve({
      ok: false,
      json: () => Promise.resolve({ error: 'The file is gone.' }),
    } as unknown as Response),
  );
  await expect(wrong.load('gone.png', settings, 256)).rejects.toThrow('The file is gone.');
});
