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
    const project = new ComfyProjectFiles(fetchFile);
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
    const failed = new ComfyProjectFiles(() => {
      throw sentinel;
    });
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
    const projects = new ComfyProjectFiles(fetchFile);
    for (const operation of [
      () => folder.read(name),
      () => folder.create(name, 'new'),
      () => folder.write(name, 'replace'),
      () => folder.rename(name, 'safe'),
      () => folder.rename('safe', name),
      () => folder.delete(name),
      () => projects.write(name, 'replace'),
      () => projects.move('safe', name),
    ]) {
      await expect(operation()).rejects.toThrow('ambiguous');
    }
    expect(fetchFile).not.toHaveBeenCalled();
  },
);
