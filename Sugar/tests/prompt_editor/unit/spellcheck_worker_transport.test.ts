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
/** Prove the spellchecker's installed worker transport answers with the real module and dictionary. */
import { jest } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { installSpellcheckWorker } from '../../../frontend/comfyui/ui/prompt_editor/spellcheck/SpellcheckWorker.js';

const files: Record<string, string> = {
  '/module.wasm': 'frontend/static/spellcheck/sugarcubes-spellcheck.wasm',
  '/en_US.aff': 'frontend/static/spellcheck/en_US.aff',
  '/en_US.dic': 'frontend/static/spellcheck/en_US.dic',
};

/** One installed transport whose replies a test awaits one request at a time. */
function transport() {
  let deliver: ((event: MessageEvent<unknown>) => void) | undefined;
  const replies: unknown[] = [];
  let settled: () => void = () => undefined;
  installSpellcheckWorker({
    addEventListener: (_type, listener) => {
      deliver = listener;
    },
    postMessage: (value) => {
      replies.push(value);
      settled();
    },
  });
  const ask = (data: unknown): Promise<unknown> => {
    const answered = new Promise<void>((resolve) => {
      settled = resolve;
    });
    deliver?.(new MessageEvent('message', { data }));
    return answered.then(() => replies.at(-1));
  };
  const send = (data: unknown): void => deliver?.(new MessageEvent('message', { data }));
  return { ask, send, replies };
}

const load = { module: '/module.wasm', aff: '/en_US.aff', dic: '/en_US.dic', words: ['zorblax'] };

test('the transport loads once and answers checks with the real dictionary', async () => {
  const fetched: string[] = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = jest.fn((input: RequestInfo | URL) => {
    const url = String(input);
    fetched.push(url);
    const file = files[url];
    return Promise.resolve(
      file ? new Response(readFileSync(file)) : new Response(null, { status: 404 }),
    );
  });
  try {
    const { ask, send, replies } = transport();
    await expect(ask({ id: 1, kind: 'check', words: ['garden'] })).resolves.toEqual({
      id: 1,
      status: 'failed',
      message: 'The spellchecker was asked before it was loaded.',
    });
    send({ id: 2, kind: 'unknown' });
    expect(replies).toHaveLength(1);
    await expect(ask({ id: 3, kind: 'load', load })).resolves.toEqual({
      id: 3,
      status: 'ready',
      value: true,
    });
    await expect(ask({ id: 4, kind: 'load', load })).resolves.toEqual({
      id: 4,
      status: 'ready',
      value: true,
    });
    await expect(
      ask({ id: 5, kind: 'check', words: ['garden', 'beautful', 'zorblax'] }),
    ).resolves.toEqual({ id: 5, status: 'ready', value: [true, false, true] });
    expect(fetched.sort()).toEqual(['/en_US.aff', '/en_US.dic', '/module.wasm']);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('an unreadable dictionary fails the load with its address and status', async () => {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = jest.fn(() => Promise.resolve(new Response(null, { status: 503 })));
  try {
    const { ask } = transport();
    await expect(ask({ id: 1, kind: 'load', load })).resolves.toMatchObject({
      id: 1,
      status: 'failed',
      message: expect.stringMatching(/could not read \/.+ \(503\)/),
    });
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('a load that failed is forgotten, so the next load reads the restored dictionary', async () => {
  const previousFetch = globalThis.fetch;
  let outage = true;
  globalThis.fetch = jest.fn((input: RequestInfo | URL) => {
    const url = String(input);
    const file = files[url];
    if (url === '/en_US.dic' && outage) return Promise.resolve(new Response(null, { status: 503 }));
    return Promise.resolve(
      file ? new Response(readFileSync(file)) : new Response(null, { status: 404 }),
    );
  });
  try {
    const { ask } = transport();
    await expect(ask({ id: 1, kind: 'load', load })).resolves.toMatchObject({
      id: 1,
      status: 'failed',
      message: expect.stringMatching(/en_US\.dic \(503\)/),
    });
    outage = false;
    await expect(ask({ id: 2, kind: 'load', load })).resolves.toEqual({
      id: 2,
      status: 'ready',
      value: true,
    });
    await expect(ask({ id: 3, kind: 'check', words: ['garden', 'beautful'] })).resolves.toEqual({
      id: 3,
      status: 'ready',
      value: [true, false],
    });
  } finally {
    globalThis.fetch = previousFetch;
  }
});
