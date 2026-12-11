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
/** Verify the native job route and wire forms that the list and action clients share. */
import { jest } from '@jest/globals';
import { ComfyQueueActions } from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueActions.js';

test('job detail and cancellation preserve every reserved character in one native job ID', async () => {
  const requests: [string, RequestInit | undefined][] = [];
  const changed = jest.fn<() => void>();
  const api = {
    fetchApi: async (route: string, init?: RequestInit) => {
      requests.push([route, init]);
      return {
        ok: true,
        json: async () => ({
          workflow: { extra_data: { extra_pnginfo: { workflow: { id: 1 } } } },
        }),
      } as Response;
    },
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  };
  const actions = new ComfyQueueActions(api, {}, changed);
  const id = 'a/b?c#d +%雪';
  const path = '/jobs/a%2Fb%3Fc%23d%20%2B%25%E9%9B%AA';
  expect(await actions.workflow(id)).toEqual({ id: 1 });
  await actions.cancel(id);
  await actions.cancelAll([]);
  await actions.cancelAll([id, 'other']);
  expect(requests).toEqual([
    [path, undefined],
    [path + '/cancel', { method: 'POST' }],
    [
      '/jobs/cancel',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ job_ids: [id, 'other'] }),
      },
    ],
  ]);
  expect(changed).toHaveBeenCalledTimes(2);
});

test('queue clearing and history removal notify once per successful native mutation', async () => {
  const sent: [string, unknown][] = [];
  const changed = jest.fn<() => void>();
  const api = {
    fetchApi: async (path: string, init?: RequestInit) => {
      sent.push([path, JSON.parse(String(init?.body)) as unknown]);
      return { ok: sent.length <= 3, status: 409 } as Response;
    },
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  };
  const actions = new ComfyQueueActions(api, {}, changed);
  await actions.clearWaiting();
  await actions.remove('owned');
  await actions.clearFinished();
  await expect(actions.remove('conflict')).rejects.toThrow('409');
  expect(sent).toEqual([
    ['/queue', { clear: true }],
    ['/history', { delete: ['owned'] }],
    ['/history', { clear: true }],
    ['/history', { delete: ['conflict'] }],
  ]);
  expect(changed).toHaveBeenCalledTimes(3);
});
