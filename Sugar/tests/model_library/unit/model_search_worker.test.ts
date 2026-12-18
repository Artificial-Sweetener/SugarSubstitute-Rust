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
/** Prove the model search entry answers only inside its worker and only for admitted requests. */
import { expect, jest, test } from '@jest/globals';

test('extension discovery in the page leaves host messages untouched', async () => {
  const listen = jest.spyOn(window, 'addEventListener');
  const post = jest.spyOn(window, 'postMessage').mockImplementation(() => {});
  const previous = window.onmessage;
  const received: unknown[] = [];
  window.onmessage = (event) => {
    received.push(event.data);
  };
  try {
    const handler = window.onmessage;
    await import('../../../frontend/comfyui/ui/model_library/ModelSearchWorker.js');
    expect(listen.mock.calls.filter(([type]) => type === 'message')).toHaveLength(0);
    expect(window.onmessage).toBe(handler);
    const reply = { protocol: 'sugarcubes.canvas', requestId: 1, type: 'context.reply' };
    window.dispatchEvent(new MessageEvent('message', { data: reply }));
    expect(received).toEqual([reply]);
    expect(post).not.toHaveBeenCalled();
  } finally {
    window.onmessage = previous;
    listen.mockRestore();
    post.mockRestore();
  }
});

test('importing the entry again by new URLs still subscribes nothing in the page', async () => {
  const listen = jest.spyOn(window, 'addEventListener');
  try {
    const entry = '../../../frontend/comfyui/ui/model_library/ModelSearchWorker.js';
    const first: unknown = await import(`${entry}?realm-retry=1`);
    const second: unknown = await import(`${entry}?realm-retry=2`);
    // Each URL is its own module record, so the entry's top level ran again.
    expect(second).not.toBe(first);
    expect(listen.mock.calls.filter(([type]) => type === 'message')).toHaveLength(0);
  } finally {
    listen.mockRestore();
  }
});

/** Install the worker on a port the test drives, as its dedicated scope would. */
async function installed() {
  const { installModelSearchWorker } = await import(
    '../../../frontend/comfyui/ui/model_library/ModelSearchWorker.js'
  );
  const listeners: ((event: MessageEvent<unknown>) => void)[] = [];
  const postMessage = jest.fn<(value: unknown) => void>();
  installModelSearchWorker({
    addEventListener: (_type, listener) => {
      listeners.push(listener);
    },
    postMessage,
  });
  const send = (data: unknown): unknown => {
    const answered = postMessage.mock.calls.length;
    for (const listener of listeners) listener(new MessageEvent('message', { data }));
    return postMessage.mock.calls[answered]?.[0];
  };
  return { send, postMessage };
}

const rows = [
  { id: 'a', value: 'one/alpha.safetensors', title: 'Alpha', text: 'alpha one/alpha.safetensors' },
  { id: 'b', value: 'two/beta.safetensors', title: 'Beta', text: 'beta two/beta.safetensors' },
  { id: 'literal:loras:None', value: 'None', title: 'None', text: 'none beta' },
];

test('a browsing surface answers with the positions of rows holding every term', async () => {
  const { send } = await installed();
  expect(
    send({ surface: 'chooser', changed: rows, order: rows.map((row) => row.id) }),
  ).toBeUndefined();
  expect(send({ surface: 'chooser', terms: ['beta'], candidates: null })).toEqual([1, 2]);
  expect(send({ surface: 'chooser', terms: ['beta', 'two/'], candidates: null })).toEqual([1]);
  // A shortlist limits catalog rows; a literal host choice is in no index, so it is always read.
  expect(send({ surface: 'chooser', terms: ['bet'], candidates: ['a'] })).toEqual([2]);
  // Another surface holds its own view of the catalog.
  expect(send({ surface: 'field', terms: ['beta'], candidates: null })).toEqual([]);
});

test('the inline surface answers with ranked hits addressed by position', async () => {
  const { send } = await installed();
  send({ surface: 'inline', changed: rows.slice(0, 2), order: ['a', 'b'] });
  const hits = send({ surface: 'inline', terms: ['beta'], candidates: null });
  expect(hits).toHaveLength(1);
  expect(hits).toMatchObject([{ position: 1 }]);
  // A shortlist names the only rows read.
  expect(send({ surface: 'inline', terms: ['alp'], candidates: ['b'] })).toEqual([]);
});

test.each([
  ['a message that is not a request', 'beta'],
  ['an unknown surface', { surface: 'elsewhere', terms: ['beta'], candidates: null }],
  ['terms that are not a list', { surface: 'chooser', terms: 'beta', candidates: null }],
  ['a term that is not text', { surface: 'chooser', terms: [1], candidates: null }],
  ['an absent shortlist decision', { surface: 'chooser', terms: ['beta'] }],
  [
    'a shortlist that is not a list of identities',
    { surface: 'chooser', terms: [], candidates: [1] },
  ],
  [
    'a row without its text',
    { surface: 'chooser', changed: [{ id: 'a', value: 'a', title: 'A' }] },
  ],
  ['an order that is not a list of identities', { surface: 'chooser', changed: [], order: [1] }],
  ['a host page message', { protocol: 'sugarcubes.canvas', requestId: 1, type: 'context.reply' }],
])('the worker refuses %s and answers nothing', async (_name, request) => {
  const { send, postMessage } = await installed();
  expect(() => send(request)).toThrow('Invalid model search request.');
  expect(postMessage).not.toHaveBeenCalled();
});

test('an order naming a row the page never sent is refused', async () => {
  const { send } = await installed();
  expect(() => send({ surface: 'field', changed: [], order: ['ghost'] })).toThrow(
    'Missing model search row',
  );
});
