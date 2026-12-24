// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
// Execute the production session bridge; fake only the browser and WebView2 boundaries.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { Script, createContext } from 'node:vm';

const source = readFileSync(new URL('../src/main_actor/session/bridge.js', import.meta.url), 'utf8');
const origin = 'http://127.0.0.1:8188';
const webview = 'webview-main-1';
const scope = { installation: 'installation-a', profile: 'profile-a', workspace: 'workspace-a', backend: 'backend-a' };
const mediaPath = '/__sugarsubstitute/media/';
const requestId = '01234567-89ab-4cde-8f01-23456789abcd';
const outputId = '11111111-2222-4333-8444-555555555555';
const binding = {
  entryId: '22222222-3333-4444-8555-666666666666', runtimeSession: 'runtime-a',
  generation: 1, graphRevision: 2, sourceRevision: 3, navigationRevision: 4,
};
const message = (extra = {}) =>
  ({ protocol: 'sugarcubes.desktop-session', version: 1, origin, scope: { ...scope }, requestId, type: 'state.read', ...extra });
const normalize = value => JSON.parse(JSON.stringify(value));
const settle = () => new Promise(resolve => setImmediate(resolve));

// Match the host's composition: the bridge expression receives the session descriptor.
function fixture({ descriptor = { scope, origin, webview }, pageOrigin = origin, framed = false, post } = {}) {
  const posted = [], native = new Map(), page = new Map(), window = {};
  window.top = framed ? {} : window;
  const context = createContext({
    window, TextEncoder,
    location: { origin: pageOrigin },
    chrome: { webview: {
      postMessage: value => { if (post) post(value); posted.push(normalize(value)); },
      addEventListener: (name, listener) => native.set(name, listener),
      removeEventListener: (name, listener) => { if (native.get(name) === listener) native.delete(name); },
    } },
    addEventListener: (name, listener) => page.set(name, listener),
  });
  new Script(`${source.trimEnd()}(${JSON.stringify(descriptor)});`).runInContext(context);
  return {
    host: window.sugarcubesSessionHost, posted, native, page,
    deliver: data => native.get('message')?.({ data }),
    hide: () => page.get('pagehide')?.(),
  };
}
function refused(code) {
  return error => {
    assert.equal(error.message, '');
    assert.equal(error.cause.code, `session.transport.${code}`);
    return true;
  };
}

test('the bridge installs only in the top document of the host origin', () => {
  for (const options of [{ framed: true }, { pageOrigin: 'http://127.0.0.1:8189' }, { pageOrigin: 'http://localhost:8188' }]) {
    const page = fixture(options);
    assert.equal(page.host, undefined);
    assert.equal(page.native.size, 0);
    assert.equal(page.page.size, 0);
  }
  const page = fixture();
  assert.deepEqual(normalize({ scope: page.host.scope, origin: page.host.origin, webview: page.host.webview }), { scope, origin, webview });
  assert.equal(Object.isFrozen(page.host), true);
  assert.equal(page.host.media, undefined);
});

test('a send for another session, origin, protocol or version never reaches the host', async () => {
  const page = fixture();
  const foreign = [
    message({ protocol: 'sugarcubes.panel' }),
    message({ version: 2 }),
    message({ origin: 'http://127.0.0.1:8189' }),
    message({ scope: undefined }),
    message({ requestId: 'request-1' }),
    ...Object.keys(scope).map(key => message({ scope: { ...scope, [key]: 'another' } })),
  ];
  for (const value of foreign) await assert.rejects(page.host.send(value), refused('scope'));
  await assert.rejects(page.host.send(undefined), refused('bound'));
  await assert.rejects(page.host.send(message({ text: 'x'.repeat(524288) })), refused('bound'));
  assert.deepEqual(page.posted, []);
});

test('a send settles once, on the reply addressed to this webview and ticket', async () => {
  const page = fixture();
  const outcomes = [];
  const first = page.host.send(message()).then(() => outcomes.push('first accepted'));
  const second = page.host.send(message()).then(() => outcomes.push('second accepted'), error => outcomes.push(error.cause.code));
  assert.deepEqual(page.posted, [1, 2].map(ticket => ({ sessionTransport: 1, webview, ticket, message: message() })));
  for (const reply of [
    { sessionTransport: 1, webview: 'webview-main-0', ticket: 1, accepted: true },
    { sessionTransport: 2, webview, ticket: 1, accepted: true },
    { sessionTransport: 1, webview, ticket: 7, accepted: true },
    { webview, ticket: 1, accepted: true },
    null,
  ]) page.deliver(reply);
  await settle();
  assert.deepEqual(outcomes, []);
  page.deliver({ sessionTransport: 1, webview, ticket: 1, accepted: true });
  page.deliver({ sessionTransport: 1, webview, ticket: 2, accepted: 'yes' });
  page.deliver({ sessionTransport: 1, webview, ticket: 2, accepted: true });
  await Promise.all([first, second]);
  assert.deepEqual(outcomes, ['first accepted', 'session.transport.refused']);
});

test('pending sends are bounded and a failed post leaves nothing pending', async () => {
  const page = fixture();
  const held = Array.from({ length: 8 }, () => page.host.send(message()));
  await assert.rejects(page.host.send(message()), refused('capacity'));
  assert.equal(page.posted.length, 8);
  page.deliver({ sessionTransport: 1, webview, ticket: 1, accepted: true });
  await held[0];
  const ninth = page.host.send(message());
  assert.equal(page.posted.at(-1).ticket, 9);
  for (const ticket of [2, 3, 4, 5, 6, 7, 8, 9]) page.deliver({ sessionTransport: 1, webview, ticket, accepted: true });
  await Promise.all([...held, ninth]);

  const failing = fixture({ post: () => { throw new Error('native post failed'); } });
  for (let attempt = 0; attempt < 9; attempt++) await assert.rejects(failing.host.send(message()), refused('post'));
});

test('only a host event for this webview and session scope reaches a subscriber', () => {
  const page = fixture();
  const received = [];
  const unsubscribe = page.host.subscribe(value => received.push(normalize(value)));
  const event = (extra = {}, envelope = {}) => ({ sessionTransport: 1, webview, message: message(extra), ...envelope });
  for (const foreign of [
    event({}, { webview: 'webview-main-0' }),
    event({}, { sessionTransport: 2 }),
    event({ protocol: 'sugarcubes.panel' }),
    event({ version: 2 }),
    event({ origin: 'http://127.0.0.1:8189' }),
    ...Object.keys(scope).map(key => event({ scope: { ...scope, [key]: 'another' } })),
    { sessionTransport: 1, webview },
  ]) page.deliver(foreign);
  assert.deepEqual(received, []);
  page.deliver(event({ type: 'state.changed' }));
  assert.deepEqual(received, [message({ type: 'state.changed' })]);
  unsubscribe();
  page.deliver(event({ type: 'state.changed' }));
  assert.equal(received.length, 1);

  for (let count = 0; count < 8; count++) page.host.subscribe(() => {});
  assert.throws(() => page.host.subscribe(() => {}), refused('subscription'));
  assert.throws(() => fixture().host.subscribe('listener'), refused('subscription'));
});

test('leaving the page closes the bridge: pending sends fail and nothing is delivered or sent after', async () => {
  const page = fixture({ descriptor: { scope, origin, webview, mediaPath } });
  const received = [];
  page.host.subscribe(value => received.push(value));
  const pending = page.host.send(message());
  page.hide();
  await assert.rejects(pending, refused('closed'));
  assert.equal(page.native.size, 0);
  await assert.rejects(page.host.send(message()), refused('closed'));
  assert.throws(() => page.host.subscribe(() => {}), refused('subscription'));
  assert.equal(page.host.media.assetUrl(outputId, binding), null);
  assert.equal(page.posted.length, 1);
  assert.deepEqual(received, []);
});

test('a media address carries exactly the six binding fields under the host origin', () => {
  const page = fixture({ descriptor: { scope, origin, webview, mediaPath } });
  const media = page.host.media;
  assert.equal(media.version, 1);
  const url = new URL(media.assetUrl(outputId, binding));
  assert.equal(url.origin, origin);
  assert.equal(url.pathname, `${mediaPath}${outputId}`);
  assert.deepEqual(JSON.parse(url.searchParams.get('binding')), binding);
  for (const [output, value] of [
    ['output-1', binding],
    [outputId, undefined],
    [outputId, { ...binding, extra: 1 }],
    [outputId, { ...binding, entryId: 'entry-1' }],
    [outputId, { ...binding, runtimeSession: '' }],
    [outputId, { ...binding, runtimeSession: 'r'.repeat(257) }],
    [outputId, { ...binding, generation: -1 }],
    [outputId, { ...binding, navigationRevision: 1.5 }],
    [outputId, Object.fromEntries(Object.entries(binding).slice(1))],
  ]) assert.equal(media.assetUrl(output, value), null);
});
