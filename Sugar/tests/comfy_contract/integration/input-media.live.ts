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
/** Exercise native annotated input paths and the codecs behind image and mask editing. */
import { test, expect } from '../support/LiveComfy.js';
import type { APIRequestContext } from '@playwright/test';
import UPNG from 'upng-js';
import { readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

async function decodedPreview(request: APIRequestContext, kind: 'image' | 'mask', source: URL) {
  const png = await readFile(source);
  const uploaded = await request.post('/upload/image', {
    multipart: {
      image: { name: basename(source.pathname), mimeType: 'image/png', buffer: Buffer.from(png) },
      type: 'input',
      overwrite: 'true',
    },
  });
  await expect(uploaded).toBeOK();
  const receipt: unknown = await uploaded.json();
  if (!isRecord(receipt) || typeof receipt.name !== 'string')
    throw new Error('Missing uploaded filename');
  const result = await request.post('/sugarcubes/v2/canvas-inputs/preview', {
    data: {
      file: receipt.name,
      maximumSize: 0,
      settings: {
        kind,
        classType: kind === 'image' ? 'LoadImage' : 'LoadImageMask',
        field: 'image',
        inputs: kind === 'image' ? {} : { channel: 'green' },
      },
    },
  });
  await expect(result).toBeOK();
  expect(result.headers()['content-type']).toContain('image/png');
  return UPNG.decode(Uint8Array.from(await result.body()).buffer);
}

/** Retain the decoded frame even when the first mismatching dimension or sample fails. */
async function capturePreview(image: ReturnType<typeof UPNG.decode>) {
  const observed = {
    width: image.width,
    height: image.height,
    rgba: Array.from(new Uint8Array(UPNG.toRGBA8(image)[0]!)),
  };
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  return observed;
}

for (const kind of ['image', 'mask'] as const) {
  test(`native ${kind} preview preserves the selected channel and dimensions after upload`, async ({
    request,
  }) => {
    const samples = [10, 20, 30, 127, 40, 50, 60, 255];
    const decoded = await decodedPreview(
      request,
      kind,
      new URL('../support/translucent-source.png', import.meta.url),
    );
    expect(await capturePreview(decoded)).toEqual({
      width: 2,
      height: 1,
      rgba: kind === 'image' ? samples : [20, 20, 20, 255, 50, 50, 50, 255],
    });
  });
}

test('an opaque source keeps every RGB pixel and full alpha after native decoding', async ({
  request,
}) => {
  const decoded = await decodedPreview(
    request,
    'image',
    new URL('../support/opaque-source.png', import.meta.url),
  );
  expect(await capturePreview(decoded)).toEqual({
    width: 2,
    height: 1,
    rgba: [10, 20, 30, 255, 40, 50, 60, 255],
  });
});

test('an output with reserved URL characters opens at full resolution and keeps its original file bytes', async ({
  loaded: page,
  request,
}) => {
  const file = {
    filename: 'compat + % & #.png',
    subfolder: 'compat nested/encoded',
    type: 'output',
  } as const;
  const original = await readFile(new URL('../support/opaque-source.png', import.meta.url));
  const uploaded = await request.post('/upload/image', {
    multipart: {
      image: { name: file.filename, mimeType: 'image/png', buffer: original },
      subfolder: file.subfolder,
      type: file.type,
      overwrite: 'true',
    },
  });
  await expect(uploaded).toBeOK();
  expect(await uploaded.json()).toMatchObject({
    name: file.filename,
    subfolder: file.subfolder,
    type: file.type,
  });
  const measured = await page.evaluate(async (file) => {
    const transferModule =
      '/extensions/SugarCubes/comfyui/ui/output_saving/OutputTransferClient.js';
    const downloadModule =
      '/extensions/SugarCubes/comfyui/ui/model_library/ComfyOutputImageDownload.js';
    const dimensionsModule =
      '/extensions/SugarCubes/comfyui/ui/input_canvas/infrastructure/BrowserWorkflowFileDimensions.js';
    const {
      outputFileUrl,
    }: typeof import('../../../frontend/comfyui/ui/output_saving/OutputTransferClient.js') =
      await import(transferModule);
    const {
      readComfyOutputImage,
    }: typeof import('../../../frontend/comfyui/ui/model_library/ComfyOutputImageDownload.js') =
      await import(downloadModule);
    const {
      BrowserWorkflowFileDimensions,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/BrowserWorkflowFileDimensions.js') =
      await import(dimensionsModule);
    const address = new URL(outputFileUrl(location.origin, file));
    const download = await readComfyOutputImage(
      address.href,
      file.filename,
      new AbortController().signal,
    );
    const alias = await fetch('/api' + address.pathname + address.search);
    return {
      path: address.pathname + address.search,
      dimensions: await new BrowserWorkflowFileDimensions(document).read(file),
      download: {
        name: download.name,
        type: download.type,
        bytes: Array.from(new Uint8Array(await download.arrayBuffer())),
      },
      apiView: {
        status: alias.status,
        bytes: Array.from(new Uint8Array(await alias.arrayBuffer())),
      },
    };
  }, file);
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(measured),
    contentType: 'application/json',
  });
  expect(measured.path).toBe(
    '/view?filename=compat+%2B+%25+%26+%23.png&subfolder=compat+nested%2Fencoded&type=output',
  );
  expect(measured.dimensions).toEqual({ width: 2, height: 1 });
  expect(measured.download).toEqual({
    name: file.filename,
    type: 'image/png',
    bytes: [...original],
  });
  expect(measured.apiView).toEqual({ status: 200, bytes: [...original] });
});
