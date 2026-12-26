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
/** Read non-square native LATENTs through the registered SugarCubes measurement sink. */
import { expect, test } from '../support/LiveComfy.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

test('the registered spatial sink measures native latent width and height in sample units', async ({
  request,
}, info) => {
  const latent = (width: number, height: number) => ({
    class_type: 'EmptyLatentImage',
    inputs: { width, height, batch_size: 1 },
  });
  const submit = await request.post('/api/prompt', {
    data: {
      prompt: {
        '1': latent(128, 64),
        '2': latent(192, 128),
        '3': {
          class_type: 'SugarCubes.SpatialProbeMeasurement',
          inputs: { latent_a: ['1', 0], latent_b: ['2', 0] },
        },
      },
    },
  });
  await expect(submit).toBeOK();
  const receipt: unknown = await submit.json();
  if (!isRecord(receipt) || typeof receipt.prompt_id !== 'string')
    throw new Error('Comfy did not return a prompt ID for the latent measurement.');
  const id = receipt.prompt_id;
  try {
    const history = async () => {
      const response = await request.get('/api/history/' + encodeURIComponent(id));
      await expect(response).toBeOK();
      const body: unknown = await response.json();
      return isRecord(body) ? body[id] : undefined;
    };
    await expect
      .poll(history, { message: 'Native execution publishes the latent measurement to history' })
      .toBeDefined();
    const entry = await history();
    const output: unknown = isRecord(entry) && isRecord(entry.outputs) ? entry.outputs['3'] : null;
    // The status messages carry this run's prompt id and clock; only the outcome is comparable.
    const status = isRecord(entry) && isRecord(entry.status) ? entry.status : null;
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({
        output,
        status: status && { status_str: status.status_str, completed: status.completed },
      }),
    });
    expect(
      output,
      'S1: EmptyLatentImage BCHW samples must yield [width, height] for each input in order',
    ).toEqual({
      spatial_dimensions: [
        [16, 8],
        [24, 16],
      ],
    });
  } finally {
    await expect(await request.post('/api/history', { data: { delete: [id] } })).toBeOK();
  }
});
