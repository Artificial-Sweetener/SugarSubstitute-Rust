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
/** Check the server currently behind the page before the first scene can be sent. */
import { expect, jest, test } from '@jest/globals';
import { requireSerialComfyQueue } from '../../../frontend/comfyui/ui/core/ComfySystemStats.js';
import {
  ComfyPromptQueueBridge,
  type ComfyPromptQueueApi,
} from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyPromptQueueBridge.js';

test('a server restart with concurrent workflows blocks the next group before its first job', async () => {
  let argv = ['main.py', '--cpu'];
  const read = jest.fn(async () => ({ system: { argv } }));
  const send = jest.fn(async (_place: number, payload: unknown) => ({
    prompt_id: String(payload),
  }));
  const api: ComfyPromptQueueApi = { queuePrompt: send };
  const sceneFailure = jest.fn();
  const queue = new ComfyPromptQueueBridge({
    api,
    transform: async (payload) => ({ payload }),
    expand: (payload) => (payload === 'group' ? ['one', 'two'] : null),
    checkScenes: () => requireSerialComfyQueue(read),
    sceneFailure,
  });
  queue.install();
  await api.queuePrompt?.(0, 'group');
  expect(send).toHaveBeenCalledTimes(2);
  expect(read).toHaveBeenCalledWith('/system_stats');
  argv = ['main.py', '--max-concurrent-workflows', '2'];
  await expect(api.queuePrompt?.(0, 'group')).rejects.toThrow('--max-concurrent-workflows 1');
  expect(send).toHaveBeenCalledTimes(2);
  expect(sceneFailure).toHaveBeenCalledWith({
    confirmed: 0,
    total: 2,
    cause: expect.any(Error),
    attempted: false,
    payload: 'one',
  });
  await api.queuePrompt?.(0, 'ordinary');
  expect(send).toHaveBeenCalledTimes(3);
  expect(read).toHaveBeenCalledTimes(2);
  queue.dispose();
});

test.each([
  ['--max-concurrent-workflows=2'],
  ['--max-concurrent', '2'],
  ['--max-concurrent-workflows', '1', '--max-concurrent-workflows=3'],
])('concurrent host arguments are detected: %s', async (...argv: string[]) => {
  await expect(requireSerialComfyQueue(async () => ({ system: { argv } }))).rejects.toThrow(
    'one workflow at a time',
  );
});

test('only an identifiable serial host can accept a scene group', async () => {
  for (const argv of [
    null,
    [],
    ['main.py', {}],
    ['main.py', '--max-concurrent-workflows'],
    ['main.py', '--max-concurrent-workflows=0'],
  ])
    await expect(requireSerialComfyQueue(async () => ({ system: { argv } }))).rejects.toThrow(
      'Could not verify',
    );
  for (const argv of [
    ['main.py', '--max-upload-size', '128'],
    ['main.py', '--max-concurrent-workflows', '1'],
    ['main.py', '--max-concurrent-workflows=1'],
  ])
    await expect(
      requireSerialComfyQueue(async () => ({ system: { argv } })),
    ).resolves.toBeUndefined();
});
