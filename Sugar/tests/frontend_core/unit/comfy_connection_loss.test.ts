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
/** Prove what a request does whose connection to ComfyUI ends, and when a person hears of it. */
import { expect, jest, test } from '@jest/globals';
import { ComfyApiRequests } from '../../../frontend/comfyui/ui/core/ComfyApiRequests.js';
import { ComfyUnreachable } from '../../../frontend/comfyui/ui/core/ComfyConnectionLoss.js';
import { CubeLibraryApi } from '../../../frontend/comfyui/ui/core/CubeLibraryApi.js';
import type { ApiResponse } from '../../../frontend/comfyui/ui/types/graph.js';
import { backgroundReads } from '../support/BackgroundReadsFixture.js';

type Fetch = (path: string, options?: RequestInit) => Promise<ApiResponse>;

const answer = (status = 200): ApiResponse => ({
  ok: status < 400,
  status,
  json: async () => ({}),
});
/** A browser's report of a refused or ended connection. */
const ended = () => new TypeError('Failed to fetch');
const flush = async () => {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
};

test('a read whose connection ended is made again', async () => {
  const fetchApi = jest
    .fn<Fetch>()
    .mockRejectedValueOnce(ended())
    .mockRejectedValueOnce(ended())
    .mockResolvedValue(answer());
  const requests = new ComfyApiRequests({ fetchApi });
  expect((await requests.fetchApi('/sugarcubes/status')).status).toBe(200);
  expect(fetchApi).toHaveBeenCalledTimes(3);
});

test('three ended connections in a row mean that ComfyUI is not there', async () => {
  const cause = ended();
  const fetchApi = jest.fn<Fetch>().mockRejectedValue(cause);
  const failure = await new ComfyApiRequests({ fetchApi })
    .fetchApi('/sugarcubes/status')
    .catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(ComfyUnreachable);
  expect(failure).toMatchObject({ message: 'ComfyUI could not be reached.', cause });
  expect(fetchApi).toHaveBeenCalledTimes(3);
});

test('a request that changes something is never sent twice', async () => {
  const fetchApi = jest.fn<Fetch>().mockRejectedValue(ended());
  await expect(
    new ComfyApiRequests({ fetchApi }).fetchApi('/queue', { method: 'POST' }),
  ).rejects.toBeInstanceOf(ComfyUnreachable);
  expect(fetchApi).toHaveBeenCalledTimes(1);
});

test('a read that needs a request body is made again when its caller says that it reads', async () => {
  const fetchApi = jest.fn<Fetch>().mockRejectedValueOnce(ended()).mockResolvedValue(answer());
  const api = new CubeLibraryApi({ getApi: () => ({ fetchApi }) });
  expect((await api.load('{"cube_id":"A"}')).response.status).toBe(200);
  expect(fetchApi).toHaveBeenCalledTimes(2);
});

test('an answer of any status and an aborted read are left alone', async () => {
  const refused = jest.fn<Fetch>().mockResolvedValue(answer(500));
  expect((await new ComfyApiRequests({ fetchApi: refused }).fetchApi('/a')).status).toBe(500);
  expect(refused).toHaveBeenCalledTimes(1);
  const controller = new AbortController();
  const aborted = jest.fn<Fetch>(async () => {
    controller.abort();
    throw ended();
  });
  await expect(
    new ComfyApiRequests({ fetchApi: aborted }).fetchApi('/a', { signal: controller.signal }),
  ).rejects.toThrow('Failed to fetch');
  expect(aborted).toHaveBeenCalledTimes(1);
});

test('a read made while ComfyUI is away is silent and made again when ComfyUI is back', async () => {
  const { reads, warn, reconnect } = backgroundReads();
  const refused = jest.fn<(error: unknown) => void>();
  const load = jest.fn<() => Promise<void>>().mockRejectedValueOnce(new ComfyUnreachable(ended()));
  load.mockResolvedValue();
  await reads.start('output settings', load, refused);
  expect(warn).toHaveBeenCalledTimes(1);
  reconnect();
  await flush();
  expect(load).toHaveBeenCalledTimes(2);
  reconnect();
  await flush();
  expect(load).toHaveBeenCalledTimes(2);
  expect(refused).not.toHaveBeenCalled();
});

test('an answer that says no is reported once and not asked for again', async () => {
  const { reads, reconnect } = backgroundReads();
  const refused = jest.fn<(error: unknown) => void>();
  const failure = new Error('The settings file cannot be read.');
  const load = jest.fn<() => Promise<void>>().mockRejectedValue(failure);
  await reads.start('output settings', load, refused);
  reconnect();
  await flush();
  expect(refused.mock.calls).toEqual([[failure]]);
  expect(load).toHaveBeenCalledTimes(1);
});

test('a newer read of the same thing replaces the one still owed', async () => {
  const { reads, reconnect } = backgroundReads();
  const refused = jest.fn<(error: unknown) => void>();
  const older = jest.fn<() => Promise<void>>().mockRejectedValue(new ComfyUnreachable(ended()));
  const newer = jest.fn<() => Promise<void>>().mockResolvedValue();
  await reads.start('output settings', older, refused);
  await reads.start('output settings', newer, refused);
  reconnect();
  await flush();
  expect(older).toHaveBeenCalledTimes(1);
  expect(newer).toHaveBeenCalledTimes(1);
});
