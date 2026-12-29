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
/** Prove ComfyUI API listeners are attached once and detached exactly, whatever the host does. */
import { expect, test } from '@jest/globals';
import { ComfyApiEvents } from '../../../frontend/comfyui/ui/core/ComfyApiEvents.js';
import { ComfyLogFeed } from '../../../frontend/comfyui/ui/console/ComfyLogFeed.js';

type Listener = (event: Event) => void;

/** An API client that records every attach and detach, and can fail either for one event. */
function comfyApi() {
  const listeners = new Map<string, Listener[]>();
  const calls: string[] = [];
  const host = {
    failAdd: null as string | null,
    failRemove: null as string | null,
    subscribed: [] as boolean[],
    addEventListener(name: string, listener: Listener): void {
      calls.push(`add ${name}`);
      listeners.set(name, [...(listeners.get(name) ?? []), listener]);
      if (name === host.failAdd) throw new Error('Host registration failed');
    },
    removeEventListener(name: string, listener: Listener): void {
      calls.push(`remove ${name}`);
      if (name === host.failRemove) throw new Error('Host unsubscription failed');
      listeners.set(
        name,
        (listeners.get(name) ?? []).filter((held) => held !== listener),
      );
    },
    subscribeLogs: async (enabled: boolean): Promise<void> => void host.subscribed.push(enabled),
    getRawLogs: async (): Promise<unknown> => ({
      entries: [{ t: '2026-01-01T00:00:00', m: 'kept\n' }],
    }),
  };
  const raise = (name: string, detail?: unknown): void => {
    for (const listener of [...(listeners.get(name) ?? [])])
      listener(new CustomEvent(name, { detail }));
  };
  const attached = (name: string): number => listeners.get(name)?.length ?? 0;
  return { host, calls, raise, attached };
}

test('a listener attached twice is one subscription and detaching it leaves the host clean', () => {
  const { host, calls, raise, attached } = comfyApi();
  const events = new ComfyApiEvents(host);
  const seen: string[] = [];
  const listener = (event: Event): void => void seen.push(event.type);

  events.addEventListener('status', listener);
  events.addEventListener('status', listener);
  raise('status');
  expect(seen).toEqual(['status']);
  expect(attached('status')).toBe(1);

  events.removeEventListener('status', listener);
  events.removeEventListener('status', listener);
  raise('status');
  expect(seen).toEqual(['status']);
  expect(calls).toEqual(['add status', 'remove status']);
});

test('detaching a listener this owner never attached leaves another owner’s subscription alone', () => {
  const { host, calls, raise } = comfyApi();
  const seen: string[] = [];
  const foreign = (event: Event): void => void seen.push(event.type);
  host.addEventListener('status', foreign);
  const events = new ComfyApiEvents(host);

  events.removeEventListener('status', foreign);
  events.release(() => {});
  raise('status');

  expect(seen).toEqual(['status']);
  expect(calls).toEqual(['add status']);
});

test('release detaches a listener the host kept before failing and goes on past a failed detach', () => {
  const { host, attached } = comfyApi();
  const events = new ComfyApiEvents(host);
  const listener = (): void => {};
  host.failAdd = 'progress';
  events.addEventListener('status', listener);
  expect(() => events.addEventListener('progress', listener)).toThrow('Host registration failed');
  events.addEventListener('executed', listener);
  expect(attached('progress')).toBe(1);

  host.failRemove = 'status';
  const failures: string[] = [];
  events.release((name, error) => failures.push(`${name}: ${String(error)}`));

  expect(failures).toEqual(['status: Error: Host unsubscription failed']);
  expect(attached('progress')).toBe(0);
  expect(attached('executed')).toBe(0);
  // What could not be detached is not asked for again.
  events.release((name) => failures.push(name));
  expect(failures).toHaveLength(1);
});

test('a client without events is refused before anything is attached', () => {
  expect(() => new ComfyApiEvents({ addEventListener: () => {} })).toThrow(
    'ComfyUI API events are unavailable.',
  );
  expect(() => new ComfyApiEvents(null)).toThrow(TypeError);
});

/** Let the feed's requests to the host settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A feed whose host must refuse nothing. */
function logFeed(host: unknown): ComfyLogFeed {
  return new ComfyLogFeed(host, (error) => {
    throw error;
  });
}

test('a reopened log feed delivers each line once and a closed feed delivers none', async () => {
  const { host, raise, attached } = comfyApi();
  const feed = logFeed(host);
  const first: string[] = [];
  const second: string[] = [];

  feed.open((lines) => first.push(...lines));
  await settle();
  raise('logs', { entries: [{ t: '2026-01-01T00:00:01', m: 'one' }] });
  feed.open((lines) => second.push(...lines));
  // Written while the kept output is read again: shown after it, not lost.
  raise('logs', { entries: [{ t: '2026-01-01T00:00:02', m: 'two' }] });
  await settle();
  raise('logs', { entries: [{ t: '2026-01-01T00:00:03', m: 'three' }] });
  expect(first).toEqual(['kept', 'one']);
  expect(second).toEqual(['two', 'three']);
  expect(attached('logs')).toBe(1);
  expect(attached('reconnected')).toBe(1);

  feed.close();
  feed.close();
  raise('logs', { entries: [{ t: '2026-01-01T00:00:04', m: 'four' }] });
  raise('reconnected');
  await settle();
  expect(second).toEqual(['two', 'three']);
  expect(attached('logs')).toBe(0);
  expect(attached('reconnected')).toBe(0);
  expect(host.subscribed).toEqual([true, true, false]);
});

test('fifty owners that replace one another leave the host only the last owner’s listeners', () => {
  const { host, raise, attached } = comfyApi();
  const names = ['status', 'progress', 'executed', 'execution_error'];
  const seen: number[] = [];
  let previous: ComfyApiEvents | null = null;
  for (let cycle = 0; cycle < 50; cycle++) {
    const events = new ComfyApiEvents(host);
    for (const name of names) events.addEventListener(name, () => void seen.push(cycle));
    previous?.release(() => {});
    previous = events;
    expect(names.map(attached)).toEqual([1, 1, 1, 1]);
  }

  for (const name of names) raise(name);
  expect(seen).toEqual([49, 49, 49, 49]);
  previous?.release(() => {});
  for (const name of names) raise(name);
  expect(seen).toHaveLength(4);
  expect(names.map(attached)).toEqual([0, 0, 0, 0]);
});

test('a feed reopened fifty times holds one listener and a closed feed holds none', async () => {
  const { host, raise, attached } = comfyApi();
  const feed = logFeed(host);
  const seen: number[] = [];
  for (let cycle = 0; cycle < 50; cycle++) {
    feed.open(() => void seen.push(cycle));
    expect(attached('logs')).toBe(1);
  }

  await settle();
  raise('logs', { entries: [{ t: '2026-01-01T00:00:01', m: 'line' }] });
  // The last reader alone receives the kept output and the new line.
  expect(seen).toEqual([49, 49]);
  feed.close();
  raise('logs', { entries: [{ t: '2026-01-01T00:00:02', m: 'late' }] });
  expect(seen).toEqual([49, 49]);
  expect(attached('logs')).toBe(0);
});
