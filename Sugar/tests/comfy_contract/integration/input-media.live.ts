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
import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import { test, expect } from '../support/LiveComfy.js';
import type { APIRequestContext } from '@playwright/test';
import UPNG from 'upng-js';
import { createHash, randomUUID } from 'node:crypto';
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
    // The first decode loads the host's image nodes, which a busy host does late.
    timeout: OPERATION_HANG_GUARD_MS,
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

test('native loader selection follows current scalar and ordered files and reports malformed storage', async ({
  loaded: page,
}) => {
  const actual = await page.evaluate(async () => {
    const path =
      '/extensions/SugarCubes/comfyui/ui/input_canvas/infrastructure/ComfyInputBinding.js';
    const {
      createComfyInputBinding,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/ComfyInputBinding.js') =
      await import(path);
    const node = window.LiteGraph?.createNode('LoadImage');
    const widget = node?.widgets?.find((field) => field.name === 'image');
    if (!node || !widget) throw new Error('Comfy LoadImage has no image field.');
    const loader = {
      classType: 'LoadImage',
      field: 'image',
      kind: 'image',
      channel: null,
      ordered: false,
    } as const;
    const unused = (): never => {
      throw new Error('Reading a detached file selection requested media or canvas access.');
    };
    const errors: string[] = [];
    widget.last_value = 'stale.png';
    widget.value = '';
    const binding = createComfyInputBinding(node, loader, {
      host: () => null,
      canvases: { editable: () => false, provisions: () => false },
      legacy: { read: async () => null },
      files: { load: unused, interpret: unused },
      verifyFile: unused,
      verifiedFile: unused,
      maskEditing: { prepare: unused },
      refreshPreviews: unused,
      report: (error) => errors.push(String(error)),
    });
    try {
      const empty = binding.state.files;
      widget.value = 'first.png';
      const scalar = binding.state.files;
      widget.value = ['second.png', '', 'first.png', 'second.png'];
      const ordered = binding.state.files;
      widget.value = ['first.png', 3];
      let malformed: string | null = null;
      try {
        void binding.state;
      } catch (error) {
        malformed = error instanceof Error ? error.message : String(error);
      }
      return { empty, scalar, ordered, malformed, errors };
    } finally {
      binding.dispose();
    }
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(actual),
    contentType: 'application/json',
  });
  expect(actual).toEqual({
    empty: [],
    scalar: ['first.png'],
    ordered: ['second.png', 'first.png', 'second.png'],
    malformed: 'A source loader must choose a file or an ordered file list.',
    errors: [],
  });
});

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

test('staged image bytes remain immutable when a project mask is overwritten', async ({
  loaded: page,
}, info) => {
  const samples = await Promise.all(
    ['opaque-source.png', 'translucent-source.png'].map((file) =>
      readFile(new URL('../support/' + file, import.meta.url)),
    ),
  );
  const [first, changed] = samples.map((bytes) => createHash('sha256').update(bytes).digest('hex'));
  const observed = await page.evaluate(
    async ([first, changed]) => {
      if (!first || !changed) throw new Error('Both reference images are required');
      const { api } = await import('/scripts/api.js');
      const ui = '/extensions/SugarCubes/comfyui/ui/';
      const sourceModule = ui + 'input_canvas/infrastructure/BrowserCanvasSourceAssets.js';
      const {
        MemoryBudgetRegistry,
      }: typeof import('../../../frontend/comfyui/ui/core/memory/MemoryBudgetRegistry.js') =
        await import(ui + 'core/memory/MemoryBudgetRegistry.js');
      const {
        InputRasterTransforms,
      }: typeof import('../../../frontend/comfyui/ui/input_canvas/application/InputRasterTransformCache.js') =
        await import(ui + 'input_canvas/application/InputRasterTransformCache.js');
      const maskModule =
        '/extensions/SugarCubes/comfyui/ui/projects/infrastructure/ComfyProjects.js';
      const {
        BrowserCanvasSourceAssets,
      }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/BrowserCanvasSourceAssets.js') =
        await import(sourceModule);
      const {
        ComfyProjectMaskInputs,
      }: typeof import('../../../frontend/comfyui/ui/projects/infrastructure/ComfyProjects.js') =
        await import(maskModule);
      const send = (path: string, init?: RequestInit) => api.fetchApi(path, init);
      const assets = new BrowserCanvasSourceAssets(
        new InputRasterTransforms(new MemoryBudgetRegistry()),
        send,
      );
      const masks = new ComfyProjectMaskInputs(send);
      const filename = 'compat + ' + crypto.randomUUID() + '.png';
      const file = (bytes: number[]) =>
        new File([new Uint8Array(bytes)], filename, { type: 'image/png' });
      const original = await assets.file(file(first));
      const alternate = await assets.file(file(changed));
      const mask = 'sugarcubes/compat masks/' + filename;
      const digest = async (path: string) => {
        const blob = await masks.get(path);
        if (!blob) throw new Error('Uploaded input could not be read: ' + path);
        const bytes = await crypto.subtle.digest('SHA-256', await blob.arrayBuffer());
        return Array.from(new Uint8Array(bytes), (value) =>
          value.toString(16).padStart(2, '0'),
        ).join('');
      };
      await masks.put(mask, file(first));
      const before = await digest(mask);
      await masks.put(mask, file(changed));
      return {
        originalName: original === 'sugarcubes/sources/' + filename,
        distinctName: original !== alternate && alternate.startsWith('sugarcubes/sources/'),
        bothVerified: assets.verified(original) && assets.verified(alternate),
        original: await digest(original),
        alternate: await digest(alternate),
        maskBefore: before,
        maskAfter: await digest(mask),
      };
    },
    samples.map((value) => Array.from(value)),
  );
  await info.attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  expect(observed).toEqual({
    originalName: true,
    distinctName: true,
    bothVerified: true,
    original: first,
    alternate: changed,
    maskBefore: first,
    maskAfter: changed,
  });
});

test('native mask routes preserve original colors and apply only the supplied alpha', async ({
  request,
}, info) => {
  const original = await readFile(new URL('../support/opaque-source.png', import.meta.url));
  const alpha = await readFile(new URL('../support/mask-upload-alpha.png', import.meta.url));
  const upload = await request.post('/upload/image', {
    multipart: {
      image: { name: 'original-' + randomUUID() + '.png', mimeType: 'image/png', buffer: original },
      type: 'input',
      subfolder: 'sugarcubes/compat masks',
      overwrite: 'false',
    },
  });
  await expect(upload).toBeOK();
  const receipt: unknown = await upload.json();
  if (!isRecord(receipt) || typeof receipt.name !== 'string')
    throw new Error('Native upload omitted its filename.');
  for (const route of ['/upload/mask', '/api/upload/mask']) {
    const filename = 'mask-' + randomUUID() + '.png';
    const fields = {
      image: { name: filename, mimeType: 'image/png', buffer: alpha },
      subfolder: 'sugarcubes/compat masks',
      type: 'input',
      overwrite: 'true',
    };
    const missing = await request.post(route, {
      multipart: {
        ...fields,
        original_ref: JSON.stringify({
          filename: 'absent.png',
          subfolder: '__sugarcubes_managed__/' + randomUUID(),
          type: 'output',
        }),
      },
    });
    const result = await request.post(route, {
      multipart: {
        ...fields,
        original_ref: JSON.stringify({
          filename: receipt.name,
          type: receipt.type,
          subfolder: receipt.subfolder,
        }),
      },
    });
    await info.attach('measured-host-state', {
      body: JSON.stringify({ route, missing: missing.status(), native: result.status() }),
      contentType: 'application/json',
    });
    expect.soft(missing.status(), route + ' rejects an unregistered managed original').toBe(404);
    await expect(
      result,
      route + ' delegates an ordinary reference to the native mask editor',
    ).toBeOK();
    expect(await result.json()).toMatchObject({
      name: filename,
      type: 'input',
      subfolder: fields.subfolder,
    });
    const pixels = await request.get('/view', {
      params: { filename, type: 'input', subfolder: fields.subfolder },
    });
    await expect(pixels).toBeOK();
    const observed = await capturePreview(UPNG.decode(Uint8Array.from(await pixels.body()).buffer));
    expect(observed, route + ' retains original RGB and replaces each alpha sample').toEqual({
      width: 2,
      height: 1,
      rgba: [10, 20, 30, 31, 40, 50, 60, 192],
    });
  }
});
