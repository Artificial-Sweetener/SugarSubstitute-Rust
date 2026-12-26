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
/** Hold the isolated host worker while a Chromium scenario operates on its waiting jobs. */
import type { APIRequestContext } from '@playwright/test';
import { expect } from '@playwright/test';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

async function submitNativePrompt(
  request: APIRequestContext,
  name: string,
  prompt: unknown,
  clientId?: string,
): Promise<string> {
  const response = await request.post('/api/prompt', {
    data: {
      prompt,
      client_id: clientId,
      extra_data: { sugarcubes_output_saving: { workflow_name: name } },
    },
  });
  await expect(response).toBeOK();
  const receipt: unknown = await response.json();
  if (!isRecord(receipt) || typeof receipt.prompt_id !== 'string')
    throw new Error('Missing queued prompt ID for ' + name);
  return receipt.prompt_id;
}

/** Submit an identifiable, CPU-only native preview to the isolated worker. */
export async function submitNativePreview(
  request: APIRequestContext,
  name: string,
  clientId?: string,
): Promise<string> {
  const prompt = {
    '1': { class_type: 'EmptyImage', inputs: { width: 16, height: 16, batch_size: 1, color: 0 } },
    '2': { class_type: 'PreviewImage', inputs: { images: ['1', 0] } },
  };
  return submitNativePrompt(request, name, prompt, clientId);
}

export async function withHeldNativeQueue<T>(
  request: APIRequestContext,
  inspect: (
    runningId: string,
    submitPreview: (name: string) => Promise<string>,
    release: () => Promise<void>,
  ) => Promise<T>,
  options: { clientId?: string; behavior?: 'hold' | 'interrupt' | 'error' | 'previews' } = {},
): Promise<T> {
  const opened = await request.post('/api/sugar-test-host/queue-gates');
  await expect(opened).toBeOK();
  const gate: unknown = await opened.json();
  if (!isRecord(gate) || typeof gate.token !== 'string')
    throw new Error('Missing queue test token');
  const release = '/api/sugar-test-host/queue-gates/' + gate.token;
  const releaseWorker = async () => {
    await expect(await request.delete(release)).toBeOK();
  };
  try {
    const hold = await submitNativePrompt(
      request,
      'Running',
      {
        '1': {
          class_type: 'SugarCompatibilityQueueHold',
          inputs: { token: gate.token, behavior: options.behavior ?? 'hold' },
        },
      },
      options.clientId,
    );
    await expect
      .poll(async () => {
        const job = await request.get('/api/jobs/' + hold);
        const body: unknown = await job.json();
        return isRecord(body) && body.status;
      })
      .toBe('in_progress');
    return await inspect(hold, (name) => submitNativePreview(request, name), releaseWorker);
  } finally {
    await expect(await request.delete(release)).toBeOK();
  }
}
