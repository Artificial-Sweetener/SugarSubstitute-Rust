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

/** Follow native SaveImage from the ordinary prompt route through history to the actual PNG. */
import type { APIRequestContext, TestInfo } from '@playwright/test';
import UPNG from 'upng-js';
import { expect, test } from '../support/LiveComfy.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

const settings = '/sugarcubes/output-saving/settings';
const privacy = '/sugar-test-host/image-privacy';

async function usingSavingPreferences(
  request: APIRequestContext,
  run: (original: Record<string, unknown>) => Promise<void>,
) {
  const read = await request.get(settings);
  await expect(read).toBeOK();
  const response: unknown = await read.json();
  if (!isRecord(response) || !isRecord(response.data) || !isRecord(response.data.preferences))
    throw new Error('The host returned no output-saving preferences.');
  const original = response.data.preferences;
  try {
    await run(original);
  } finally {
    await expect(await request.post(settings, { data: original })).toBeOK();
  }
}

async function save(request: APIRequestContext, client: string, color: number) {
  const prompt = {
    '1': { class_type: 'EmptyImage', inputs: { width: 24, height: 16, batch_size: 1, color } },
    '2': {
      class_type: 'SaveImage',
      inputs: { images: ['1', 0], filename_prefix: 'NativePolicyWitness' },
    },
  };
  const workflow = { version: 0.4, nodes: [], links: [], groups: [], extra: { witness: client } };
  const queued = await request.post('/prompt', {
    data: { client_id: client, prompt, extra_data: { extra_pnginfo: { workflow } } },
  });
  await expect(queued).toBeOK();
  const receipt: unknown = await queued.json();
  if (!isRecord(receipt) || typeof receipt.prompt_id !== 'string')
    throw new Error('Native SaveImage submission did not return its prompt identity.');
  const id = receipt.prompt_id;
  const history = async () => {
    const result = await request.get('/history/' + encodeURIComponent(id));
    await expect(result).toBeOK();
    const body: unknown = await result.json();
    return isRecord(body) && isRecord(body[id]) ? body[id] : undefined;
  };
  await expect.poll(history).toBeDefined();
  const row = await history();
  expect(row?.status).toMatchObject({ completed: true, status_str: 'success' });
  const executed = Array.isArray(row?.prompt) ? row.prompt[2] : undefined;
  const images =
    isRecord(row?.outputs) && isRecord(row.outputs['2']) ? row.outputs['2'].images : undefined;
  const image: unknown = Array.isArray(images) && images[0];
  if (
    !isRecord(image) ||
    typeof image.filename !== 'string' ||
    typeof image.subfolder !== 'string' ||
    typeof image.type !== 'string'
  )
    throw new Error('Native history did not return a downloadable SaveImage reference.');
  const file = await request.get('/view', {
    params: { filename: image.filename, subfolder: image.subfolder, type: image.type },
  });
  await expect(file).toBeOK();
  const png = UPNG.decode(Uint8Array.from(await file.body()).buffer);
  const tabs: unknown = png.tabs;
  const text = isRecord(tabs) && isRecord(tabs.tEXt) ? tabs.tEXt : {};
  return {
    node: isRecord(executed) && isRecord(executed['2']) ? executed['2'] : undefined,
    image,
    text,
    prompt,
    workflow,
    rgba: Array.from(new Uint8Array(UPNG.toRGBA8(png)[0]!).slice(0, 4)),
  };
}
async function observe(info: TestInfo, data: unknown) {
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(data),
  });
}

test('ordinary native SaveImage obeys the enabled saving policy and preserves native saving when disabled', async ({
  request,
}, info) => {
  await usingSavingPreferences(request, async (original) => {
    const reinstalled = await request.post('/sugar-test-host/reinstall-output-saving');
    await expect(reinstalled).toBeOK();
    expect(
      await reinstalled.json(),
      'native-saving-policy-hook: repeated installation retains exactly one native preparation handler',
    ).toEqual({ before: 1, after: 1, sameHandler: true });
    if (!isRecord(original.organization)) throw new Error('No native output organization setting.');
    const organization = {
      ...original.organization,
      path_pattern: 'Qualification/managed-witness-{source}',
    };
    for (const enabled of [false, true]) {
      await expect(
        await request.post(settings, {
          data: { ...original, organization, manage_workflow: enabled },
        }),
      ).toBeOK();
      const saved = await save(request, 'ordinary-policy-witness', enabled ? 0xde7132 : 0x319b65);
      const observed = {
        enabled,
        class: saved.node?.class_type,
        type: saved.image.type,
        rgba: saved.rgba,
      };
      await observe(info, observed);
      expect
        .soft(
          saved.node?.class_type,
          'native-saving-policy-hook: native history records the authorized saver for this submission',
        )
        .toBe(enabled ? 'SugarCubes.ManagedImageOutput' : 'SaveImage');
      expect
        .soft(
          saved.image.type,
          'native-saving-policy-hook: the saver publishes persistent history output',
        )
        .toBe('output');
      expect
        .soft(saved.rgba, 'native-saving-policy-hook: the stored image retains the submitted pixel')
        .toEqual(enabled ? [222, 113, 50, 255] : [49, 155, 101, 255]);
      if (enabled)
        expect
          .soft(
            saved.image.filename,
            'native-saving-policy-hook: the managed file uses the configured output name',
          )
          .toBe('managed-witness-saveimage.png');
      if (!enabled)
        expect
          .soft(
            saved.image.filename,
            'native-saving-policy-hook: disabled management preserves the native prefix',
          )
          .toMatch(/^NativePolicyWitness_/);
    }
  });
});

test('managed native PNGs obey the installed image metadata privacy flag on consecutive submissions', async ({
  request,
}, info) => {
  await usingSavingPreferences(request, async (original) => {
    await expect(
      await request.post(settings, { data: { ...original, manage_workflow: true } }),
    ).toBeOK();
    const first = await request.post(privacy, { data: false });
    await expect(first).toBeOK();
    const flag: unknown = await first.json();
    if (!isRecord(flag) || typeof flag.previous !== 'boolean')
      throw new Error('Missing original native metadata flag.');
    try {
      for (const disabled of [false, true]) {
        await expect(await request.post(privacy, { data: disabled })).toBeOK();
        const saved = await save(request, 'png-metadata-witness', disabled ? 0x18352f : 0x306890);
        await observe(info, {
          disabled,
          keys: Object.keys(saved.text).sort(),
          prompt: saved.text.prompt,
          workflow: saved.text.workflow,
        });
        expect(
          saved.node?.class_type,
          'P21: the actual image went through the SugarCubes managed saver',
        ).toBe('SugarCubes.ManagedImageOutput');
        for (const [key, value] of Object.entries({
          prompt: saved.prompt,
          workflow: saved.workflow,
        })) {
          if (disabled)
            expect
              .soft(saved.text[key], 'P21: disabled metadata omits the native ' + key + ' chunk')
              .toBeUndefined();
          else
            expect
              .soft(
                typeof saved.text[key] === 'string' ? JSON.parse(saved.text[key]) : null,
                'P21: enabled metadata embeds the exact submitted ' + key,
              )
              .toEqual(value);
        }
      }
    } finally {
      await expect(await request.post(privacy, { data: flag.previous })).toBeOK();
    }
  });
});
