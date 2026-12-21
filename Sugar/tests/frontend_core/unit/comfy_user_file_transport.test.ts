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
/** Prove the native user file request lifetime through each production repository. */
import { jest } from '@jest/globals';
import { ComfyUserFiles } from '../../../frontend/comfyui/ui/core/user_files/ComfyUserFileTransport.js';
import type { ProjectApiResponse } from '../../../frontend/comfyui/ui/projects/infrastructure/ComfyProjects.js';
import { ComfyWildcardFiles } from '../../../frontend/comfyui/ui/wildcards/infrastructure/ComfyWildcardFiles.js';
import { ComfyProjectFiles } from '../../../frontend/comfyui/ui/projects/infrastructure/ComfyProjects.js';
import { ComfyPresetRepository } from '../../../frontend/comfyui/ui/editor_actions/infrastructure/ComfyPresetRepository.js';
import { ComfyUserFolder } from '../../../frontend/comfyui/ui/core/user_files/ComfyUserFolder.js';

test('every user-file consumer retains its own callback receiver and abort deadline', async () => {
  jest.useFakeTimers();
  try {
    const active: { receiver: unknown; path: string; signal: AbortSignal }[] = [];
    const sentinel = new Error('native request aborted');
    const fetchFile = function (this: unknown, path: string, init?: RequestInit): Promise<never> {
      const signal = init?.signal;
      if (!signal) throw new Error('Native file request had no abort signal.');
      active.push({ receiver: this, path, signal });
      return new Promise((_, reject) =>
        signal.addEventListener('abort', () => reject(sentinel), { once: true }),
      );
    };
    const presets = new ComfyPresetRepository(fetchFile);
    const project = new ComfyProjectFiles(fetchFile, () => undefined);
    const wildcard = new ComfyUserFolder(fetchFile, 'sugar/wildcards', 'wildcard file');
    const checks = [presets.load(), project.read('nested/a%雪'), wildcard.read('nested/a%雪')].map(
      (promise) => expect(promise).rejects.toBe(sentinel),
    );
    [presets, project, wildcard].forEach((repository, index) =>
      expect(active[index]?.receiver).toBe(repository),
    );
    expect(active.map((request) => request.path)).toEqual([
      '/userdata/sugar%2Fpresets.json',
      '/userdata/projects%2Fnested%2Fa%25%E9%9B%AA',
      '/userdata/sugar%2Fwildcards%2Fnested%2Fa%25%E9%9B%AA',
    ]);
    jest.advanceTimersByTime(9999);
    expect(active.map((request) => request.signal.aborted)).toEqual([false, false, false]);
    jest.advanceTimersByTime(1);
    expect(active.map((request) => request.signal.aborted)).toEqual([true, false, false]);
    jest.advanceTimersByTime(19999);
    expect(active.map((request) => request.signal.aborted)).toEqual([true, false, false]);
    jest.advanceTimersByTime(1);
    await Promise.all(checks);
    expect(jest.getTimerCount()).toBe(0);
    const failed = new ComfyProjectFiles(
      () => {
        throw sentinel;
      },
      () => undefined,
    );
    await expect(failed.list()).rejects.toBe(sentinel);
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test.each(['Sky%20Blue.txt', 'a%2fb', '%FF', '../peer', 'a\\b', 'a//b', './file', ''])(
  'rejects ambiguous user file %s before sending any request',
  async (name) => {
    const fetchFile = jest.fn(async (): Promise<never> => {
      throw new Error('unexpected transport');
    });
    const folder = new ComfyUserFolder(fetchFile, 'sugar/wildcards', 'wildcard file');
    const projects = new ComfyProjectFiles(fetchFile, () => undefined);
    for (const operation of [
      () => folder.read(name),
      () => folder.create(name, 'new'),
      () => folder.write(name, 'replace'),
      () => folder.rename(name, 'safe'),
      () => folder.rename('safe', name),
      () => folder.delete(name),
      () => projects.create(name, 'replace'),
      () => projects.move('safe', name),
    ]) {
      await expect(operation()).rejects.toThrow('ambiguous');
    }
    expect(fetchFile).not.toHaveBeenCalled();
  },
);

test('a stalled body expires even when the reader ignores abort, and the next read recovers', async () => {
  jest.useFakeTimers();
  try {
    let finish!: (text: string) => void;
    const pending = new Promise<string>((resolve) => {
      finish = resolve;
    });
    const signals: AbortSignal[] = [];
    const folder = new ComfyUserFolder(
      async (_, options) => {
        if (!options?.signal) throw new Error('missing signal');
        signals.push(options.signal);
        return {
          ok: true,
          status: 200,
          json: async () => [],
          text: () => (signals.length === 1 ? pending : Promise.resolve('current')),
        };
      },
      'sugar/wildcards',
      'wildcard file',
    );
    const first = folder.read('late.txt');
    const check = expect(first).rejects.toThrow(/timed out/);
    await jest.advanceTimersByTimeAsync(30_000);
    const aborted = signals[0]?.aborted;
    finish('obsolete');
    await check;
    expect(aborted).toBe(true);
    expect(await folder.read('late.txt')).toBe('current');
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test('JSON, binary and folder error bodies share their request deadline', async () => {
  jest.useFakeTimers();
  try {
    const stalled = jest.fn(() => new Promise<never>(() => {}));
    const fetchFile = async () => ({
      ok: true,
      status: 200,
      json: stalled,
      blob: stalled,
      text: stalled,
    });
    const projects = new ComfyProjectFiles(fetchFile, () => undefined);
    const wildcards = new ComfyWildcardFiles(async () => ({
      ...(await fetchFile()),
      ok: false,
      status: 500,
    }));
    const checks = Promise.all(
      [
        new ComfyPresetRepository(fetchFile).load(),
        projects.list(),
        projects.readBytes('mask'),
        wildcards.openFolder(),
      ].map((request) => expect(request).rejects.toThrow(/timed out/)),
    );
    await jest.advanceTimersByTimeAsync(10_000);
    expect(stalled).toHaveBeenCalledTimes(4);
    expect(jest.getTimerCount()).toBe(3);
    await jest.advanceTimersByTimeAsync(20_000);
    await checks;
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test('a failed body preserves its error and clears the deadline', async () => {
  jest.useFakeTimers();
  try {
    const failure = new Error('body interrupted');
    const folder = new ComfyUserFolder(
      async () => ({
        ok: true,
        status: 200,
        json: async () => [],
        text: async () => {
          throw failure;
        },
      }),
      'sugar/wildcards',
      'wildcard file',
    );
    await expect(folder.read('failed.txt')).rejects.toBe(failure);
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test('a user change between upload and move prevents publication under another account', async () => {
  const calls: string[] = [];
  const api = {
    user: 'original',
    async fetchApi(path: string) {
      calls.push(this.user + ' ' + path);
      return {
        status: 200,
        ok: true,
        json: async () => {
          api.user = 'another';
          return decodeURIComponent(path.slice(10).split('?')[0] ?? '');
        },
      };
    },
  };
  const scope = new ComfyUserFiles<ProjectApiResponse>(() => api);
  const files = new ComfyProjectFiles(
    (path, init) => scope.fetch(path, init),
    () => scope.requireCurrent(),
  );
  await expect(files.create('Chosen.sugar', 'script')).rejects.toThrow('unconfirmed');
  expect(calls).toHaveLength(1);
  expect(calls[0]).toContain('original /userdata/projects%2F.sugar-');
});

test.each(['missing', 'other', 'broken', 'lost'])(
  'requires independent confirmation of a %s final reply',
  async (fault) => {
    const moves: string[] = [];
    const files = new ComfyProjectFiles(
      async (path) => {
        const move = path.includes('/move/');
        if (move) moves.push(path);
        if (move && fault === 'lost') throw new Error('disconnected');
        return {
          status: 200,
          ok: true,
          text: async () => '',
          blob: async () => new Blob(),
          json: async () => {
            if (!move) return decodeURIComponent(path.slice(10).split('?')[0] ?? '');
            if (fault === 'broken') throw new Error('broken body');
            return fault === 'other' ? 'projects/Other.sugar' : null;
          },
        };
      },
      () => undefined,
    );
    await expect(files.create('Chosen.sugar', 'script')).rejects.toThrow(
      'Check projects/Chosen.sugar before retrying',
    );
    expect(moves).toHaveLength(1);
  },
);
