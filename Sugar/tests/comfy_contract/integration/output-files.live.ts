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
/** Exercise Cube output writers and read their files through the installed Comfy media roots. */
import { readFile } from 'node:fs/promises';
import type { APIRequestContext } from '@playwright/test';
import UPNG from 'upng-js';
import { expect, test } from '../support/LiveComfy.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

async function upload(
  request: APIRequestContext,
  name: string,
  subfolder: string,
  type: string,
  buffer: Buffer,
  mimeType: string,
) {
  const response = await request.post('/api/upload/image', {
    multipart: {
      image: { name, mimeType, buffer },
      subfolder,
      type,
      overwrite: 'true',
    },
  });
  await expect(response).toBeOK();
  const body: unknown = await response.json();
  if (!isRecord(body) || typeof body.name !== 'string' || typeof body.subfolder !== 'string')
    throw new Error('Comfy upload did not return the stored filename and subfolder.');
  return [body.subfolder, body.name].filter(Boolean).join('/');
}

async function collectOutput(
  request: APIRequestContext,
  producer: unknown,
  slot: number,
  persistent: boolean,
  key: string,
) {
  const response = await request.post('/api/prompt', {
    data: {
      prompt: {
        '1': producer,
        '2': {
          class_type: 'SugarCubes.CubeOutput',
          inputs: {
            value: ['1', slot],
            cube_id: 'compatibility',
            instance_id: key,
            instance_alias: 'Output',
            default_alias: 'Output',
            save_outputs: persistent,
          },
        },
      },
    },
  });
  await expect(response).toBeOK();
  const receipt: unknown = await response.json();
  if (!isRecord(receipt) || typeof receipt.prompt_id !== 'string')
    throw new Error('Missing native file-writer prompt ID.');
  const id = receipt.prompt_id;
  const read = async () => {
    const response = await request.get('/api/history/' + encodeURIComponent(id));
    await expect(response).toBeOK();
    const body: unknown = await response.json();
    return isRecord(body) ? body[id] : undefined;
  };
  await expect.poll(read).toBeDefined();
  const entry = await read();
  expect(entry, 'Native file writer execution completes successfully').toMatchObject({
    status: { completed: true, status_str: 'success' },
  });
  const output: unknown = isRecord(entry) && isRecord(entry.outputs) ? entry.outputs['2'] : null;
  if (!isRecord(output)) throw new Error('Cube output history contains no file metadata.');
  return output;
}

function files(output: Record<string, unknown>, key: string) {
  const refs = output[key];
  if (!Array.isArray(refs)) throw new Error('Cube output history has no ' + key + ' file list.');
  return refs.map((file: unknown) => {
    if (
      !isRecord(file) ||
      typeof file.filename !== 'string' ||
      typeof file.type !== 'string' ||
      typeof file.subfolder !== 'string'
    )
      throw new Error('Native output metadata requires filename, subfolder and storage type.');
    return { filename: file.filename, type: file.type, subfolder: file.subfolder };
  });
}

test('native encoded 3D files retain the original bytes and extension in both Cube output destinations', async ({
  request,
}, info) => {
  const obj = Buffer.from(
    '# SugarCubes file witness\nv 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n',
    'utf8',
  );
  const model = await upload(
    request,
    'compatibility-witness.obj',
    '3d',
    'input',
    obj,
    'application/octet-stream',
  );
  const thumbnail = await upload(
    request,
    'compatibility-3d.png',
    '',
    'input',
    await readFile(new URL('../support/opaque-source.png', import.meta.url)),
    'image/png',
  );
  const producer = {
    class_type: 'Load3D',
    inputs: {
      model_file: model,
      width: 16,
      height: 16,
      image: {
        image: thumbnail,
        mask: thumbnail,
        normal: thumbnail,
        recording: '',
        camera_info: {},
      },
    },
  };
  for (const persistent of [false, true]) {
    const mode = persistent ? 'output' : 'temp';
    const output = await collectOutput(request, producer, 6, persistent, 'model-' + mode);
    const models = files(output, '3d');
    expect(
      models,
      'S2: Cube output publishes exactly one native OBJ in the selected directory',
    ).toEqual([
      {
        type: mode,
        subfolder: '',
        filename: expect.stringMatching(/^SugarCubes_model_[a-f0-9]{32}\.obj$/),
      },
    ]);
    const file = await request.get('/api/view', { params: models[0] });
    await expect(file).toBeOK();
    const data = await file.body();
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ mode, format: 'obj', contents: data.toString('utf8') }),
    });
    expect(data, 'S2: Comfy Types.File3D.save_to preserves the encoded OBJ bytes exactly').toEqual(
      obj,
    );
  }
});

test('repeated batched Cube previews allocate distinct files and successive counters in temporary and persistent storage', async ({
  request,
}, info) => {
  const seen = new Set<string>();
  for (const mode of ['temp', 'output'] as const) {
    for (const [run, color] of [0x197ec4, 0xd94723].entries()) {
      const output = await collectOutput(
        request,
        { class_type: 'EmptyImage', inputs: { width: 16, height: 24, batch_size: 2, color } },
        0,
        mode === 'output',
        mode + run,
      );
      const images = files(output, 'images');
      expect(images, 'P3: the two batch members appear in native history in order').toHaveLength(2);
      const counters: number[] = [];
      for (const ref of images) {
        expect(ref.type, 'P22: the output policy selects the correct native directory').toBe(mode);
        expect(ref.subfolder).toBe('');
        const prefix = mode === 'temp' ? 'ComfyUI_temp_' : 'SugarCubes_';
        expect(
          ref.filename,
          'P3: the native writer returns its prefix, counter and PNG extension',
        ).toMatch(new RegExp('^' + prefix + '[a-z]{5}_\\d{5}_\\.png$'));
        const number = Number(ref.filename.slice(-10, -5));
        counters.push(number);
        const path = ref.type + '/' + ref.subfolder + '/' + ref.filename;
        expect(
          seen.has(path),
          'P3: a later batch entry or run must not overwrite an earlier preview',
        ).toBe(false);
        seen.add(path);
        const response = await request.get('/api/view', { params: ref });
        await expect(
          response,
          'P22: Comfy can read the generated PNG in its declared root',
        ).toBeOK();
        const decoded = UPNG.decode(Uint8Array.from(await response.body()).buffer);
        expect([decoded.width, decoded.height]).toEqual([16, 24]);
        expect(Array.from(new Uint8Array(UPNG.toRGBA8(decoded)[0]!).slice(0, 4))).toEqual([
          color >> 16,
          (color >> 8) & 255,
          color & 255,
          255,
        ]);
      }
      expect(
        counters[1],
        'P3: the second native batch filename advances the first counter by one',
      ).toBe(counters[0] + 1);
      await info.attach('measured-host-state', {
        contentType: 'application/json',
        body: JSON.stringify({
          mode,
          run,
          count: images.length,
          counterStep: counters[1] - counters[0],
          distinct: seen.size,
        }),
      });
    }
  }
});

test('annotated native image filenames select their own input, output and temp bytes', async ({
  request,
}, info) => {
  const subfolder = 'compatibility annotation';
  const name = 'same root witness.png';
  const roots = ['input', 'output', 'temp'] as const;
  const expected = [
    [11, 22, 33, 255],
    [44, 55, 66, 255],
    [77, 88, 99, 255],
  ];
  const names: string[] = [];
  for (const [i, root] of roots.entries()) {
    const bytes = Buffer.from(UPNG.encode([Uint8Array.from(expected[i]).buffer], 1, 1, 0));
    names.push(await upload(request, name, subfolder, root, bytes, 'image/png'));
  }
  for (const [i, root] of roots.entries()) {
    const file = names[i] + ' [' + root + ']';
    const response = await request.post('/api/sugarcubes/v2/canvas-inputs/preview', {
      data: {
        file,
        maximumSize: 0,
        settings: { kind: 'image', classType: 'LoadImage', field: 'image', inputs: {} },
      },
    });
    await expect(response, 'P29: the SugarCubes input decoder resolves ' + file).toBeOK();
    const decoded = UPNG.decode(Uint8Array.from(await response.body()).buffer);
    const pixels = Array.from(new Uint8Array(UPNG.toRGBA8(decoded)[0]!));
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ file, pixels }),
    });
    expect
      .soft(pixels, 'P29: the declared ' + root + ' supplies the identically named image')
      .toEqual(expected[i]);
  }
});

test('the output and input clients of the installed pack reach their own handlers for one run\u2019s saved image', async ({
  loaded: page,
  request,
}, info) => {
  const output = await collectOutput(
    request,
    { class_type: 'EmptyImage', inputs: { width: 40, height: 20, batch_size: 1, color: 65280 } },
    0,
    true,
    'client-handlers-' + info.project.name,
  );
  const [saved] = files(output, 'images');
  const storage =
    saved?.type === 'output'
      ? ('output' as const)
      : saved?.type === 'temp'
        ? ('temp' as const)
        : null;
  if (!saved || !storage) throw new Error('The run saved no image for the clients to ask about.');
  const file = { ...saved, type: storage };
  const source = Buffer.from(
    UPNG.encode([Uint8Array.from([9, 8, 7, 255, 6, 5, 4, 255]).buffer], 2, 1, 0),
  );
  const input = await upload(
    request,
    'client handler source.png',
    '',
    'input',
    source,
    'image/png',
  );
  const measured = await page.evaluate(
    async ({ file, input }) => {
      const root = '/extensions/SugarCubes/comfyui/ui/';
      const {
        OutputArtifactClient,
      }: typeof import('../../../frontend/comfyui/ui/output_saving/OutputArtifactClient.js') =
        await import(root + 'output_saving/OutputArtifactClient.js');
      const {
        OutputMediaClient,
      }: typeof import('../../../frontend/comfyui/ui/output_saving/OutputMediaClient.js') =
        await import(root + 'output_saving/OutputMediaClient.js');
      const {
        BrowserInputRasters,
      }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/BrowserInputRasters.js') =
        await import(root + 'input_canvas/infrastructure/BrowserInputRasters.js');
      const {
        PreparedInputPromptClient,
      }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/PreparedInputPromptClient.js') =
        await import(root + 'input_canvas/infrastructure/PreparedInputPromptClient.js');
      const sent: string[] = [];
      const counted: typeof fetch = (address, init) => {
        sent.push((init?.method ?? 'GET') + ' ' + String(address));
        return fetch(address, init);
      };
      const artifacts = new OutputArtifactClient(counted);
      const first = await artifacts.receipt(file);
      if (!first.available) throw new Error('The saved image has no receipt: ' + first.code);
      const { animated, ...identity } = first.receipt;
      type Recorded = Parameters<typeof artifacts.resolve>[0];
      const recorded = { ...identity, promptId: null } as unknown as Recorded;
      const resolved = await artifacts.resolve(recorded);
      const digest = identity.digest;
      const another = (digest.startsWith('0') ? '1' : '0') + digest.slice(1);
      const changed = await artifacts.resolve({ ...recorded, digest: another });
      const crossed = async (action: string, body: unknown) => {
        const reply = await counted('/api/sugarcubes/output-saving/' + action, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        });
        const value = (await reply.json()) as { available?: unknown; code?: unknown };
        return [reply.status, value.available, value.code];
      };
      const media = new OutputMediaClient(location.origin, counted);
      const profile = await media.profile();
      const copy = await media.image(file, 'png');
      const picture = await createImageBitmap(copy.blob);
      const raster = await new BrowserInputRasters(document, (address, init) =>
        counted(address, init),
      ).load(input, { kind: 'image', classType: 'LoadImage', field: 'image', inputs: {} }, 0);
      const prompt = { '1': { class_type: 'LoadImage', inputs: { image: input } } };
      const prepared = await new PreparedInputPromptClient((address, init) =>
        counted(address, init),
      ).prepare(prompt, []);
      return {
        receipt: first.receipt,
        animated,
        resolved: resolved.available && resolved.receipt.digest === digest,
        sameFile: resolved.available && resolved.receipt.file.filename === file.filename,
        changed: changed.available ? 'available' : changed.code,
        receiptBodyToResolve: await crossed('artifact-resolve', { file }),
        resolveBodyToReceipt: await crossed('artifact-receipt', { expected: recorded }),
        copyFormat: profile.preferredCopyFormat,
        copy: [copy.mimeType, picture.width, picture.height],
        raster: [raster.width, raster.height],
        prepared,
        prompt,
        sent,
      };
    },
    { file, input },
  );
  const outcome = {
    stored: [measured.receipt.file.storage, measured.receipt.file.filename === file.filename],
    identity: [
      measured.receipt.width,
      measured.receipt.height,
      measured.receipt.media,
      measured.receipt.mime,
      measured.animated,
    ],
    resolved: measured.resolved,
    sameFile: measured.sameFile,
    changed: measured.changed,
    receiptBodyToResolve: measured.receiptBodyToResolve,
    resolveBodyToReceipt: measured.resolveBodyToReceipt,
    copy: measured.copy,
    raster: measured.raster,
    preparedUnchanged: JSON.stringify(measured.prepared) === JSON.stringify(measured.prompt),
    sent: measured.sent,
  };
  await observeInstalledBehavior(info, { file, input, measured }, outcome);
  expect(
    outcome,
    'each client\u2019s request is answered by its own handler: the receipt and the resolver share one handler and each refuses the other\u2019s request',
  ).toEqual({
    stored: [file.type, true],
    identity: [40, 20, 'image', 'image/png', false],
    resolved: true,
    sameFile: true,
    changed: 'changed',
    receiptBodyToResolve: [200, false, 'invalid_reference'],
    resolveBodyToReceipt: [200, false, 'invalid_reference'],
    copy: ['image/png', 40, 20],
    raster: [2, 1],
    preparedUnchanged: true,
    sent: [
      'POST /api/sugarcubes/output-saving/artifact-receipt',
      'POST /api/sugarcubes/output-saving/artifact-resolve',
      'POST /api/sugarcubes/output-saving/artifact-resolve',
      'GET /api/sugarcubes/output-saving/media-profile',
      'POST /api/sugarcubes/output-saving/image',
      'POST /api/sugarcubes/v2/canvas-inputs/preview',
      'POST /api/sugarcubes/v2/canvas-inputs/prepare',
      'POST /api/sugarcubes/output-saving/artifact-resolve',
      'POST /api/sugarcubes/output-saving/artifact-receipt',
    ],
  });
});
