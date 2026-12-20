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

import { expect, test } from '@jest/globals';

import { findComfyFrontendModuleNear } from '../../../frontend/comfyui/ui/surface/ComfyFrontendModuleGraph.js';

const sources: Record<string, string> = {
  'http://host/assets/GraphView-a.js':
    'import{a}from"./vendor-b.js";import{c}from"./slots-c.js";const lazy=()=>import("./lazy-d.js");',
  'http://host/assets/vendor-b.js': 'export const a=1;',
  'http://host/assets/slots-c.js': 'function syncSlotOffsets(e,t,n){}export const c=2;',
  'http://host/assets/lazy-d.js': 'function syncSlotOffsets(e,t,n){}',
};

function reader(): { read: (url: string) => Promise<string>; urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    read: async (url) => {
      urls.push(url);
      const source = sources[url];
      if (source === undefined) throw new Error('missing ' + url);
      return source;
    },
  };
}

const bindings = (): ReadonlySet<string> => new Set(['a', 'c']);

const declares = (module: { source: string }): boolean =>
  /function\s+syncSlotOffsets\s*\(/.test(module.source);

test('finds a capability in a chunk the given chunk imports, reading only its static imports', async () => {
  const { read, urls } = reader();
  const found = await findComfyFrontendModuleNear(
    'http://host/assets/GraphView-a.js',
    declares,
    read,
    bindings,
  );
  expect(found?.url).toBe('http://host/assets/slots-c.js');
  expect(urls).not.toContain('http://host/assets/lazy-d.js');
});

test('returns the given chunk when it holds the capability and null when none near it does', async () => {
  const own = reader();
  expect(
    (
      await findComfyFrontendModuleNear(
        'http://host/assets/slots-c.js',
        declares,
        own.read,
        bindings,
      )
    )?.url,
  ).toBe('http://host/assets/slots-c.js');
  expect(own.urls).toEqual(['http://host/assets/slots-c.js']);
  expect(
    await findComfyFrontendModuleNear(
      'http://host/assets/vendor-b.js',
      declares,
      reader().read,
      bindings,
    ),
  ).toBeNull();
  expect(
    await findComfyFrontendModuleNear(
      'http://host/assets/GraphView-a.js',
      (module) => module.source.includes('absent'),
      reader().read,
      bindings,
    ),
  ).toBeNull();
});

test.each([false, true])(
  'refuses competing declarations regardless of completion order (reverse %s)',
  async (reverse) => {
    const pending: Array<() => void> = [];
    const entry = 'http://host/assets/GraphView-a.js';
    const read = async (url: string): Promise<string> => {
      if (url === entry) return sources[entry]!;
      return new Promise((resolve) => {
        pending.push(() => resolve('function syncSlotOffsets(e,t,n){}'));
        if (pending.length === 2) {
          for (const finish of reverse ? pending.reverse() : pending) finish();
        }
      });
    };
    await expect(findComfyFrontendModuleNear(entry, declares, read, bindings)).rejects.toThrow(
      /ambiguous/i,
    );
  },
);

test('a failed static child keeps the result incomplete even with another match', async () => {
  const failure = new TypeError('disconnected');
  const read = async (url: string): Promise<string> => {
    if (url.endsWith('vendor-b.js')) throw failure;
    return sources[url]!;
  };
  await expect(
    findComfyFrontendModuleNear('http://host/assets/GraphView-a.js', declares, read, bindings),
  ).rejects.toBe(failure);
});
