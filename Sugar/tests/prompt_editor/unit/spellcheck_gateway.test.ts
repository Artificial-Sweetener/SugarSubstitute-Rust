/** @jest-environment node */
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
/**
 * Prove the spelling gateway loads once, persists added words, recovers from a dictionary that
 * failed to load, and never loops or runs two workers when it cannot.
 */
import { jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { SpellcheckModule } from '../../../frontend/comfyui/ui/prompt_editor/spellcheck/SpellcheckModule.js';
import {
  DICTIONARY_RETRY_WAITS_MS,
  WorkerSpellcheckGateway,
  type SpellcheckPort,
} from '../../../frontend/comfyui/ui/prompt_editor/spellcheck/WorkerSpellcheckGateway.js';

const FILES = { module: 'module', aff: 'aff', dic: 'dic' };
const signal = new AbortController().signal;
const unavailable = { status: 'unavailable', code: 'dictionary-unavailable' };

/** A worker answered in this thread by `answer`, recording every request; `stop` crashes it. */
function port(answer: (request: Record<string, unknown>) => unknown) {
  const listeners = new Map<string, ((event: never) => void)[]>();
  const requests: Record<string, unknown>[] = [];
  const terminate = jest.fn();
  const emit = (type: string, event: unknown): void => {
    for (const listener of listeners.get(type) ?? []) listener(event as never);
  };
  const worker: SpellcheckPort = {
    postMessage(message) {
      const request = message as Record<string, unknown>;
      requests.push(request);
      queueMicrotask(() => {
        let reply: unknown;
        try {
          reply = { id: request.id, status: 'ready', value: answer(request) };
        } catch (error) {
          reply = { id: request.id, status: 'failed', message: String(error) };
        }
        emit('message', { data: reply });
      });
    },
    addEventListener(type: string, listener: (event: never) => void) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener]);
    },
    terminate,
  };
  return { worker, requests, terminate, stop: () => emit('error', new Event('error')) };
}

/** A page's gateway over workers it starts through `answer`, on a clock the test moves. */
function pageGateway(
  answer: (request: Record<string, unknown>) => unknown,
  words: { read: () => readonly string[]; add: (word: string) => Promise<void> } = {
    read: () => [],
    add: async () => undefined,
  },
) {
  const workers: ReturnType<typeof port>[] = [];
  const report = jest.fn<(error: unknown) => void>();
  let time = 0;
  const gateway = new WorkerSpellcheckGateway({
    startWorker: () => {
      const started = port(answer);
      workers.push(started);
      return started.worker;
    },
    files: FILES,
    words,
    report,
    now: () => time,
  });
  return {
    gateway,
    workers,
    report,
    wait: (ms: number) => void (time += ms),
    loads: () => workers.flatMap((worker) => worker.requests).filter((r) => r.kind === 'load'),
  };
}

/** Answer checks by marking `beautful` misspelt. */
const marksBeautful = (request: Record<string, unknown>): unknown =>
  request.kind === 'check' ? (request.words as string[]).map((word) => word !== 'beautful') : true;

test('the real module checks, suggests and accepts added words', async () => {
  const read = (name: string): Uint8Array<ArrayBuffer> =>
    new Uint8Array(readFileSync(`frontend/static/spellcheck/${name}`));
  const speller = await SpellcheckModule.load(
    read('sugarcubes-spellcheck.wasm'),
    read('en_US.aff'),
    read('en_US.dic'),
  );
  expect(speller.check(['garden', 'beautful', 'victorian', 'zorblax'])).toEqual([
    true,
    false,
    true,
    false,
  ]);
  expect(speller.suggest('beautful', 8)[0]).toBe('beautiful');
  expect(speller.add('zorblax')).toBe(true);
  expect(speller.check(['zorblax'])).toEqual([true]);
});

test('the dictionary loads on the first check, with the words the person added', async () => {
  const saved = ['zorblax'];
  const add = jest.fn(async (word: string) => void saved.push(word));
  const page = pageGateway(marksBeautful, { read: () => saved, add });
  expect(page.loads()).toEqual([]);
  expect(await page.gateway.checkWords(['beautful', 'garden'], signal)).toEqual({
    status: 'ready',
    value: [false, true],
  });
  await page.gateway.checkWords(['garden'], signal);
  expect(page.loads()).toEqual([
    expect.objectContaining({ load: { ...FILES, words: ['zorblax'] } }),
  ]);
  expect(await page.gateway.addToDictionary('qwertz', signal)).toEqual({
    status: 'ready',
    value: true,
  });
  expect(add).toHaveBeenCalledWith('qwertz');
});

test('a dictionary that failed once loads again on the same worker after the wait', async () => {
  let served = false;
  const page = pageGateway((request) => {
    if (request.kind === 'load' && !served) throw new Error('en_US.dic (503)');
    return marksBeautful(request);
  });
  expect(await page.gateway.checkWords(['beautful'], signal)).toEqual(unavailable);
  expect(page.gateway.availability()).toEqual(unavailable);
  expect(page.report).toHaveBeenCalledTimes(1);
  served = true;
  // Asking again before the wait is over neither loads nor reaches the worker.
  expect(await page.gateway.checkWords(['beautful'], signal)).toEqual(unavailable);
  expect(page.loads()).toHaveLength(1);
  page.wait(DICTIONARY_RETRY_WAITS_MS[0] ?? 0);
  expect(page.gateway.availability()).toMatchObject({ status: 'available' });
  expect(await page.gateway.checkWords(['beautful', 'garden'], signal)).toEqual({
    status: 'ready',
    value: [false, true],
  });
  expect(page.loads()).toHaveLength(2);
  expect(page.workers).toHaveLength(1);
  expect(page.workers[0]?.terminate).not.toHaveBeenCalled();
});

test('a dictionary that never loads is tried once per wait, then spelling stays off', async () => {
  const page = pageGateway((request) => {
    if (request.kind === 'load') throw new Error('en_US.dic (503)');
    return [];
  });
  for (let question = 0; question < 40; question += 1) {
    expect(await page.gateway.checkWords(['garden'], signal)).toEqual(unavailable);
    page.wait(1_000);
  }
  expect(page.loads()).toHaveLength(DICTIONARY_RETRY_WAITS_MS.length + 1);
  expect(page.workers).toHaveLength(1);
  expect(page.gateway.availability()).toEqual(unavailable);
  page.wait(10 * 60_000);
  expect(await page.gateway.checkWords(['garden'], signal)).toEqual(unavailable);
  expect(page.loads()).toHaveLength(DICTIONARY_RETRY_WAITS_MS.length + 1);
  const finals = page.report.mock.calls.filter(([error]) =>
    String(error).includes('Spelling is off'),
  );
  expect(finals).toHaveLength(1);
});

test('a worker that stops is replaced before the next load, so one worker runs at a time', async () => {
  const page = pageGateway(marksBeautful);
  expect(await page.gateway.checkWords(['garden'], signal)).toMatchObject({ status: 'ready' });
  page.workers[0]?.stop();
  page.workers[0]?.stop();
  expect(page.report).toHaveBeenCalledTimes(1);
  expect(page.gateway.availability()).toEqual(unavailable);
  expect(await page.gateway.checkWords(['garden'], signal)).toEqual(unavailable);
  expect(page.workers).toHaveLength(1);
  page.wait(DICTIONARY_RETRY_WAITS_MS[0] ?? 0);
  expect(await page.gateway.checkWords(['beautful'], signal)).toEqual({
    status: 'ready',
    value: [false],
  });
  expect(page.workers).toHaveLength(2);
  expect(page.workers[0]?.terminate).toHaveBeenCalledTimes(1);
  expect(page.workers[1]?.terminate).not.toHaveBeenCalled();
  expect(page.loads()).toHaveLength(2);
});

test('a disposed gateway stops its worker and answers unavailable without loading', async () => {
  const page = pageGateway(marksBeautful);
  page.gateway.dispose();
  expect(page.workers[0]?.terminate).toHaveBeenCalledTimes(1);
  expect(page.gateway.availability()).toEqual(unavailable);
  expect(await page.gateway.checkWords(['garden'], signal)).toEqual(unavailable);
  expect(page.loads()).toEqual([]);
  expect(page.workers).toHaveLength(1);
});

test('an aborted question settles as cancelled without waiting for the worker', async () => {
  const page = pageGateway(() => true);
  const controller = new AbortController();
  controller.abort();
  expect(await page.gateway.suggest('beautful', 8, controller.signal)).toEqual({
    status: 'cancelled',
  });
});
