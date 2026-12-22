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
/** Prove requests go through the API client's current fetch and that job ids need no secure origin. */
import { afterEach, expect, jest, test } from '@jest/globals';
import { ComfyApiRequests } from '../../../frontend/comfyui/ui/core/ComfyApiRequests.js';
import { randomUuid } from '../../../frontend/comfyui/ui/core/RandomUuid.js';
import type { ApiResponse } from '../../../frontend/comfyui/ui/types/graph.js';

function reply(value: unknown, ok = true): ApiResponse {
  return { ok, status: ok ? 200 : 500, json: async () => value };
}

afterEach(() => {
  jest.useRealTimers();
});

test('a request is sent by the fetch the API client carries at that moment, with the client as receiver', async () => {
  const receivers: unknown[] = [];
  const api = {
    async fetchApi(this: unknown, path: string, options?: RequestInit): Promise<ApiResponse> {
      receivers.push(this);
      return reply({ sent: 'first', path, method: options?.method });
    },
  };
  const requests = new ComfyApiRequests(api);
  expect(await (await requests.fetchApi('/a', { method: 'POST' })).json()).toEqual({
    sent: 'first',
    path: '/a',
    method: 'POST',
  });
  const first = api.fetchApi;
  api.fetchApi = async function (this: unknown, path) {
    receivers.push(this);
    return reply({ sent: 'replacement', path });
  };
  expect(await (await requests.fetchApi('/b')).json()).toEqual({ sent: 'replacement', path: '/b' });
  api.fetchApi = first;
  expect(await (await requests.fetchApi('/c')).json()).toMatchObject({ sent: 'first' });
  expect(receivers).toEqual([api, api, api]);
});

test('an API client without a fetch is unavailable, and a request through it fails', async () => {
  for (const api of [null, undefined, 'api', {}, { fetchApi: 'no' }]) {
    const requests = new ComfyApiRequests(api);
    expect(requests.available).toBe(false);
    await expect(requests.fetchApi('/queue')).rejects.toThrow('Comfy fetchApi is unavailable.');
  }
  const late: { fetchApi?: () => Promise<ApiResponse> } = {};
  const requests = new ComfyApiRequests(late);
  late.fetchApi = async () => reply({});
  expect(requests.available).toBe(true);
});

test('a JSON read returns the body of a successful reply and refuses every other reply', async () => {
  const replies: unknown[] = [reply({ held: 1 }), reply({ held: 2 }, false), { ok: true }, null];
  const signals: unknown[] = [];
  const requests = new ComfyApiRequests({
    fetchApi: async (_path: string, options?: RequestInit) => {
      signals.push(options?.signal);
      return replies.shift();
    },
  });
  const controller = new AbortController();
  expect(await requests.json('/queue', controller.signal)).toEqual({ held: 1 });
  for (let refused = 0; refused < 3; refused++)
    await expect(requests.json('/queue', controller.signal)).rejects.toThrow(
      'Comfy /queue request did not return a successful response.',
    );
  expect(signals).toEqual(Array.from({ length: 4 }, () => controller.signal));
});

test('a timed read gives up after fifteen seconds and leaves no timer behind an answered one', async () => {
  jest.useFakeTimers();
  let answered = false;
  const requests = new ComfyApiRequests({
    fetchApi: (_path: string, options?: RequestInit) =>
      answered
        ? Promise.resolve(reply({ answered: true }))
        : new Promise<ApiResponse>((_resolve, reject) => {
            const signal = options?.signal;
            signal?.addEventListener('abort', () =>
              reject(signal.reason instanceof Error ? signal.reason : new Error('aborted')),
            );
          }),
  });
  const silent = requests.timedJson('/queue').then(
    () => 'answered',
    (error: unknown) => (error instanceof Error ? error.message : 'failed'),
  );
  await jest.advanceTimersByTimeAsync(14_999);
  expect(jest.getTimerCount()).toBe(1);
  await jest.advanceTimersByTimeAsync(1);
  expect(await silent).toBe('Comfy /queue timed out after 15 seconds.');
  answered = true;
  expect(await requests.timedJson('/queue')).toEqual({ answered: true });
  expect(jest.getTimerCount()).toBe(0);
});

test('a job id is a lowercase version 4 UUID on an origin without crypto.randomUUID', () => {
  const secure = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
  Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
  try {
    const ids = Array.from({ length: 64 }, randomUuid);
    for (const id of ids)
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(ids).size).toBe(ids.length);
  } finally {
    if (secure) Object.defineProperty(crypto, 'randomUUID', secure);
    else Reflect.deleteProperty(crypto, 'randomUUID');
  }
});
