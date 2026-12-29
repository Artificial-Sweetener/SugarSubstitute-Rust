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
/** Exercise the document's shared discovery limits without importing a host module. */
import { installedImporter } from '../../../frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.js';
import { NativeRendererAcquisition } from '../../../frontend/comfyui/ui/surface/NativeRendererAcquisition.js';
import { ComfyRuntimeAssetUnavailableError } from '../../../frontend/comfyui/ui/surface/ComfyRuntimeAssetRequest.js';
import { discoverComfyFrontendModules } from '../../../frontend/comfyui/ui/surface/ComfyFrontendModuleGraph.js';
import { expect, jest, test } from '@jest/globals';
import {
  comfyRuntimeDiscovery,
  retireComfyRuntimeDiscovery,
  ComfyRuntimeDiscovery,
} from '../../../frontend/comfyui/ui/surface/ComfyRuntimeDiscovery.js';

const entry = 'https://host/studio/assets/index-one.js';
const child = 'https://host/studio/assets/GraphView-two.js';

test('two consumers share one read and wait out its dropped delivery together', async () => {
  jest.useFakeTimers();
  const script = document.createElement('script');
  script.type = 'module';
  script.src = '/assets/index-ready.js';
  document.head.replaceChildren(script);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
  const fetcher = jest
    .fn(async () => reply('delivered'))
    .mockRejectedValueOnce(new TypeError('offline'));
  Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetcher });
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  const consumers = [1, 2].map(() => new NativeRendererAcquisition());
  try {
    const load = () => comfyRuntimeDiscovery(document).read(script.src);
    const session = comfyRuntimeDiscovery(document);
    const results = consumers.map((consumer) => consumer.acquire(load));
    await settled();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
    await jest.runAllTimersAsync();
    await expect(Promise.all(results)).resolves.toEqual(['delivered', 'delivered']);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(comfyRuntimeDiscovery(document)).toBe(session);
    expect(session.cost()).toEqual({ requests: 1, peak: 1, reason: undefined });
  } finally {
    jest.useRealTimers();
    warn.mockRestore();
    for (const consumer of consumers) consumer.cancel();
    retireComfyRuntimeDiscovery(document);
    if (original) Object.defineProperty(globalThis, 'fetch', original);
    else Reflect.deleteProperty(globalThis, 'fetch');
    script.remove();
  }
});

/** Let every answer already on its way arrive. */
async function settled(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve();
}

/** Answer one read with this module text. */
function reply(text: string) {
  return { ok: true, status: 200, text: async () => text };
}

test('shares one flight across callers and rejects an arbitrary address', async () => {
  const fetch = jest.fn(async () => reply('export {}'));
  const session = new ComfyRuntimeDiscovery(entry, fetch);
  const one = session.read(child);
  expect(session.read(child)).toBe(one);
  await expect(one).resolves.toBe('export {}');
  expect(await session.read(child)).toBe('export {}');
  expect(session.cost()).toMatchObject({ requests: 1, peak: 1 });
  for (const url of [
    'https://host/studio/extensions/GraphView-two.js',
    'https://peer/studio/assets/GraphView-two.js',
    'https://host/studio/assets/%2e%2e/GraphView-two.js',
    'https://host/studio/assets/GraphView-two.js#other',
    'https://person@host/studio/assets/GraphView-two.js',
    'https://host/studio/assets/GraphView-two.js?url=bad',
    'data:text/javascript,export{}',
  ])
    await expect(session.read(url)).rejects.toThrow(/asset/i);
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('reads what ComfyUI ships, whatever its size', async () => {
  const session = new ComfyRuntimeDiscovery(entry, async () => reply('é'.repeat(3_000_000)));
  for (const url of [entry, child, child.replace('two', 'three')])
    expect(await session.read(url)).toHaveLength(3_000_000);
});

test('stops excessive requests and caps concurrent work even with overlapping walks', async () => {
  let active = 0;
  let peak = 0;
  const session = new ComfyRuntimeDiscovery(entry, async () => {
    active++;
    peak = Math.max(peak, active);
    await Promise.resolve();
    active--;
    return reply('ok');
  });
  await Promise.all(
    Array.from({ length: 12 }, (_, i) => session.read(child.replace('two', String(i)))),
  );
  expect(peak).toBeLessThanOrEqual(2);
  await expect(session.read(entry)).rejects.toThrow(/request/i);
  expect(session.cost().requests).toBe(12);
});

test('cancels pending work and refuses late results after a document is retired', async () => {
  let answer: (result: string) => void = () => undefined;
  const pending = new Promise<string>((resolve) => {
    answer = resolve;
  });
  const session = new ComfyRuntimeDiscovery(entry, async () => reply(await pending));
  const result = session.read(entry);
  session.retire();
  answer('late');
  await expect(result).rejects.toThrow(/retired/i);
  await expect(session.read(child)).rejects.toThrow(/retired/i);
});

test('waits for ComfyUI to answer, however long it takes, without a timer', async () => {
  jest.useFakeTimers();
  try {
    let answer: (response: ReturnType<typeof reply>) => void = () => undefined;
    const session = new ComfyRuntimeDiscovery(
      entry,
      () => new Promise((resolve) => (answer = resolve)),
    );
    const pending = session.read(entry);
    await jest.advanceTimersByTimeAsync(3_600_000);
    expect(jest.getTimerCount()).toBe(0);
    answer(reply('ready'));
    await expect(pending).resolves.toBe('ready');
  } finally {
    jest.useRealTimers();
  }
});

test('reads a dropped file again until ComfyUI delivers it, once for all its readers', async () => {
  jest.useFakeTimers();
  try {
    const warn = jest.fn();
    const request = jest
      .fn(async () => reply('delivered'))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ ok: false, status: 503, text: async () => '' });
    const session = new ComfyRuntimeDiscovery(entry, request, { warn });
    const readers = [session.read(child), session.read(child)];
    await jest.advanceTimersByTimeAsync(500);
    expect(request).toHaveBeenCalledTimes(2);
    expect(session.received(child)).toBe(false);
    await jest.advanceTimersByTimeAsync(1_000);
    await expect(Promise.all(readers)).resolves.toEqual(['delivered', 'delivered']);
    expect(request).toHaveBeenCalledTimes(3);
    expect(session.cost()).toMatchObject({ requests: 1 });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test('retiring a document ends its repeated reads and leaves no timers', async () => {
  jest.useFakeTimers();
  try {
    const request = jest.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const session = new ComfyRuntimeDiscovery(entry, request, { warn: jest.fn() });
    const pending = expect(session.read(child)).rejects.toThrow(/retired/i);
    await jest.advanceTimersByTimeAsync(20_000);
    const asked = request.mock.calls.length;
    expect(asked).toBeGreaterThan(3);
    session.retire();
    await pending;
    await jest.advanceTimersByTimeAsync(20_000);
    expect(request).toHaveBeenCalledTimes(asked);
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test('an import waits out a dropped module the same way, and reports a broken one at once', async () => {
  jest.useFakeTimers();
  try {
    const session = new ComfyRuntimeDiscovery(entry, async () => reply('ok'), { warn: jest.fn() });
    const dropped = new ComfyRuntimeAssetUnavailableError(child, new TypeError('Failed to fetch'));
    const load = jest.fn(async () => 'module').mockRejectedValueOnce(dropped);
    const pending = session.deliver(load);
    await jest.advanceTimersByTimeAsync(500);
    await expect(pending).resolves.toBe('module');
    const broken = new SyntaxError('Unexpected token');
    await expect(session.deliver(() => Promise.reject(broken))).rejects.toBe(broken);
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test('a failed child remains incomplete until explicit invalidation', async () => {
  const failure = new Error('offline');
  const request = jest.fn(async () => {
    throw failure;
  });
  const session = new ComfyRuntimeDiscovery(entry, request);
  await expect(session.read(child)).rejects.toBe(failure);
  await expect(session.read(child)).rejects.toBe(failure);
  expect(request).toHaveBeenCalledTimes(1);
  session.retire();
  const next = new ComfyRuntimeDiscovery(entry, async () => reply('ok'));
  await expect(next.read(child)).resolves.toBe('ok');
});

test('only the active document and its unique installed entry can start discovery', () => {
  const script = document.createElement('script');
  script.type = 'module';
  script.src = '/assets/index-demo.js';
  document.head.replaceChildren(script);
  try {
    const session = comfyRuntimeDiscovery(document);
    expect(comfyRuntimeDiscovery(document)).toBe(session);
    const peer = document.implementation.createHTMLDocument();
    peer.head.append(script.cloneNode());
    expect(() => comfyRuntimeDiscovery(peer)).toThrow(/entry/i);
    script.src = '/assets/index-next.js';
    expect(comfyRuntimeDiscovery(document)).not.toBe(session);
    expect(session.cost().reason).toMatch(/retired/i);
    const other = document.createElement('script');
    other.type = 'module';
    other.src = '/assets/index-peer.js';
    document.head.append(other);
    expect(() => comfyRuntimeDiscovery(document)).toThrow(/entry/i);
    other.remove();
    script.src = entry;
    expect(() => comfyRuntimeDiscovery(document)).toThrow(/entry/i);
  } finally {
    retireComfyRuntimeDiscovery(document);
    script.remove();
  }
});

test('cyclic dependencies terminate and excessive links fail before walking children', async () => {
  const script = document.createElement('script');
  script.type = 'module';
  script.src = entry;
  document.head.replaceChildren(script);
  const requirement = [{ key: 'unavailable', matches: () => false }];
  try {
    const fetch = jest.fn(async (url: string) =>
      url === entry ? 'import "./GraphView-two.js"' : 'import "./index-one.js"',
    );
    const result = await discoverComfyFrontendModules(document, requirement, fetch);
    expect(result.modules.size).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(2);
    const wide = jest.fn(async () => '"./decoy.js",'.repeat(1025));
    await expect(discoverComfyFrontendModules(document, requirement, wide)).rejects.toThrow(
      /link limit/i,
    );
    expect(wide).toHaveBeenCalledTimes(1);
  } finally {
    script.remove();
  }
});

test('the execution boundary refuses unrelated URLs and cannot borrow another operation’s blob', async () => {
  const script = document.createElement('script');
  script.type = 'module';
  script.src = '/assets/index-ready.js';
  document.head.append(script);
  try {
    const session = comfyRuntimeDiscovery(document);
    const load = installedImporter(document, session.read);
    const code = 'data:text/javascript,globalThis.__unverifiedRun=1';
    for (const url of [
      code,
      'blob:' + location.origin + '/foreign',
      new URL('unread.js', script.src).href,
      new URL('/extensions/plugin.js', script.src).href,
      'https://other.test/assets/main.js',
      script.src + '?retry=1',
    ])
      await expect(load(url)).rejects.toThrow(/unverified/i);
    expect(Object.hasOwn(globalThis, '__unverifiedRun')).toBe(false);
    retireComfyRuntimeDiscovery(document);
    await expect(load(script.src)).rejects.toThrow(/superseded/i);
  } finally {
    retireComfyRuntimeDiscovery(document);
    script.remove();
  }
});
