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
import { TextDecoder } from 'node:util';
import { advanceComfyRuntimeReadiness } from '../../../frontend/comfyui/ui/core/ComfyRuntimeReadiness.js';
import { NativeRendererAcquisition } from '../../../frontend/comfyui/ui/surface/NativeRendererAcquisition.js';
import { ReadableStream } from 'node:stream/web';
import { discoverComfyFrontendModules } from '../../../frontend/comfyui/ui/surface/ComfyFrontendModuleGraph.js';
import { expect, jest, test } from '@jest/globals';
import {
  comfyRuntimeDiscovery,
  retireComfyRuntimeDiscovery,
  ComfyRuntimeDiscovery,
} from '../../../frontend/comfyui/ui/surface/ComfyRuntimeDiscovery.js';

const entry = 'https://host/studio/assets/index-one.js';
const child = 'https://host/studio/assets/GraphView-two.js';

test('two consumers share an offline result and a single fresh read on reconnect', async () => {
  const script = document.createElement('script');
  script.type = 'module';
  script.src = '/assets/index-ready.js';
  document.head.replaceChildren(script);
  const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch');
  const fetcher = jest
    .fn(async () => reply('recovered'))
    .mockRejectedValueOnce(new TypeError('offline'));
  Object.defineProperty(globalThis, 'fetch', { configurable: true, value: fetcher });
  const consumers = [1, 2].map(() => new NativeRendererAcquisition(document, { warn: jest.fn() }));
  try {
    const load = () => comfyRuntimeDiscovery(document).read(script.src);
    const first = comfyRuntimeDiscovery(document);
    const results = consumers.map((consumer) => consumer.acquire(load));
    await expect(load()).rejects.toMatchObject({ name: 'ComfyRuntimeAssetUnavailableError' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    advanceComfyRuntimeReadiness(document);
    await expect(Promise.all(results)).resolves.toEqual(['recovered', 'recovered']);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(first.cost().reason).toMatch(/retired/i);
  } finally {
    for (const consumer of consumers) consumer.cancel();
    retireComfyRuntimeDiscovery(document);
    if (original) Object.defineProperty(globalThis, 'fetch', original);
    else Reflect.deleteProperty(globalThis, 'fetch');
    script.remove();
  }
});

/** Simulate a non-streaming response while preserving the browser's UTF-8 byte accounting. */
function reply(text: string) {
  return { ok: true, status: 200, text: async () => text };
}

test('shares one flight across callers, charges bytes once and rejects an arbitrary address', async () => {
  const fetch = jest.fn(async () => reply('export {}'));
  const session = new ComfyRuntimeDiscovery(entry, fetch);
  const one = session.read(child);
  expect(session.read(child)).toBe(one);
  await expect(one).resolves.toBe('export {}');
  expect(await session.read(child)).toBe('export {}');
  expect(session.cost()).toMatchObject({ requests: 1, bytes: 9, peak: 1 });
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

test('bounds the document rather than multiplying the allowance by the number of readers', async () => {
  const fetch = jest.fn(async () => reply('é'.repeat(750_000)));
  const session = new ComfyRuntimeDiscovery(entry, fetch);
  await session.read(entry);
  await session.read(child);
  await expect(session.read(child.replace('two', 'three'))).rejects.toThrow(/byte/i);
  expect(session.cost().bytes).toBe(3_000_000);
  await expect(session.read(child.replace('two', 'four'))).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(3);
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

test('hard deadline settles an unresponsive transport and leaves no timers', async () => {
  jest.useFakeTimers();
  try {
    const session = new ComfyRuntimeDiscovery(entry, () => new Promise(() => undefined));
    const result = expect(session.read(entry)).rejects.toThrow(/deadline/i);
    await jest.advanceTimersByTimeAsync(3300);
    await result;
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.useRealTimers();
  }
});

test('an answered module survives a frozen page and leaves its remaining budget for the next read', async () => {
  jest.useFakeTimers();
  try {
    const session = new ComfyRuntimeDiscovery(entry, (url) =>
      url === entry ? Promise.resolve(reply('ready')) : new Promise(() => undefined),
    );
    const pending = session.read(entry);
    const clock = jest.spyOn(performance, 'now').mockReturnValue(4_000);
    jest.advanceTimersByTime(4_000);
    clock.mockRestore();
    await expect(pending).resolves.toBe('ready');
    expect(session.cost().elapsed).toBe(250);
    await jest.advanceTimersByTimeAsync(10_000);
    expect(session.cost().elapsed).toBe(250);
    const next = expect(session.read(child)).rejects.toThrow(/deadline/i);
    await jest.advanceTimersByTimeAsync(2_500);
    await next;
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.restoreAllMocks();
    jest.useRealTimers();
  }
});

test('a response after the elapsed ceiling cannot be admitted before the timer wakes', async () => {
  jest.useFakeTimers();
  try {
    const session = new ComfyRuntimeDiscovery(entry, async () => reply('late'));
    const pending = session.read(entry);
    jest.spyOn(performance, 'now').mockReturnValue(6_501);
    await expect(pending).rejects.toThrow(/deadline/i);
    expect(session.received(entry)).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  } finally {
    jest.restoreAllMocks();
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

test('charges overlapping streamed chunks before either response can exceed the session limit', async () => {
  Object.assign(globalThis, { TextDecoder });
  const cancel = jest.fn<() => void>();
  const request = jest.fn(async () => {
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(2_000_000));
      },
      cancel,
    });
    return { ...reply(''), body: body as unknown as Response['body'] };
  });
  const session = new ComfyRuntimeDiscovery(entry, request);
  const a = session.read(entry);
  const b = session.read(child);
  await Promise.all([expect(a).rejects.toThrow(/byte/i), expect(b).rejects.toThrow(/byte/i)]);
  expect(cancel).toHaveBeenCalled();
  expect(session.cost()).toMatchObject({ bytes: 2_000_000, requests: 2, peak: 2 });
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
    advanceComfyRuntimeReadiness(document);
    await expect(load(script.src)).rejects.toThrow(/superseded/i);
  } finally {
    retireComfyRuntimeDiscovery(document);
    script.remove();
  }
});
