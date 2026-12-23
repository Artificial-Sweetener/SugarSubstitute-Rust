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
/** Prove SugarCubes' own updater feeds the Updates entry only where no host updater exists. */
import { expect, test } from '@jest/globals';
import { DeclaredHost } from '../../../integrations/shared/HostDescription.js';
import { HOST_PROTOCOLS } from '../../../frontend/comfyui/ui/core/embedded/PanelRuntime.js';
import { HostDescriptionState } from '../../../frontend/comfyui/ui/core/embedded/HostDescriptionState.js';
import { UpdateSourceSlot } from '../../../frontend/comfyui/ui/core/updates/UpdateSource.js';
import {
  attachSelfUpdateWhenUnhosted,
  comfySelfUpdateTransport,
  decodeSelfUpdateState,
  selfUpdateSnapshot,
  type SelfUpdateReply,
  type SelfUpdateTransport,
} from '../../../frontend/comfyui/ui/core/updates/SelfUpdateSource.js';

function state(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema: 1,
    currentVersion: '0.15.3',
    state: 'up-to-date',
    availableVersion: null,
    failure: null,
    notManaged: null,
    lastCheckedAt: 1762876800000,
    revision: 1,
    notice: null,
    uncheckedSources: [],
    ...overrides,
  };
}

/** A backend fixture that answers each request with the next queued state. */
function backend(replies: Record<string, unknown>[]) {
  const requests: { method: string; path: string; body: unknown }[] = [];
  const pushed = new Set<(payload: unknown) => void>();
  const reconnects = new Set<() => void>();
  let next = 0;
  const transport: SelfUpdateTransport = {
    request: (method, path, body): Promise<SelfUpdateReply> => {
      requests.push({ method, path, body });
      const reply = replies[Math.min(next, replies.length - 1)];
      next += 1;
      return Promise.resolve({ status: 200, body: reply });
    },
    subscribe: (receive) => {
      pushed.add(receive);
      return () => pushed.delete(receive);
    },
    subscribeReconnect: (reconnected) => {
      reconnects.add(reconnected);
      return () => reconnects.delete(reconnected);
    },
  };
  return {
    transport,
    requests,
    push: (payload: unknown) => {
      for (const receive of [...pushed]) receive(payload);
    },
    reconnect: () => {
      for (const reconnected of [...reconnects]) reconnected();
    },
    listening: () => pushed.size,
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const FIRST_BACKEND = 1_800_000_000_000;
const RESTARTED_BACKEND = FIRST_BACKEND + 45_000;

/** A standalone page whose source has read the first two replies, with what its entry shows. */
async function standalonePage(replies: Record<string, unknown>[]) {
  const host = new HostDescriptionState();
  host.settle(DeclaredHost.standalone);
  const updates = new UpdateSourceSlot();
  const fixture = backend(replies);
  attachSelfUpdateWhenUnhosted({ host, updates, transport: fixture.transport, report: () => {} });
  await flush();
  const source = updates.read();
  if (!source) throw new Error('The standalone page attached no updater source.');
  const shown = (): [string, string] | null => {
    const snapshot = source.read();
    return snapshot ? [snapshot.currentVersion, snapshot.status.state] : null;
  };
  return { fixture, source, shown };
}

/** The state a page holds when the backend it loaded from is about to be replaced. */
const heldBeforeRestart = state({
  currentVersion: '1.0.0',
  state: 'scheduled',
  availableVersion: '1.1.0',
  revision: 8,
  lifetime: FIRST_BACKEND,
});

test('attaches only after a standalone description settles, then reads and checks', async () => {
  const host = new HostDescriptionState();
  const updates = new UpdateSourceSlot();
  const fixture = backend([state({ state: 'idle', lastCheckedAt: null }), state({ revision: 2 })]);
  attachSelfUpdateWhenUnhosted({ host, updates, transport: fixture.transport, report: () => {} });
  expect(updates.read()).toBeNull();
  host.settle(DeclaredHost.standalone);
  const source = updates.read();
  expect(source?.applies).toBe('comfyui-restart');
  await flush();
  expect(fixture.requests.map((request) => request.path)).toEqual([
    '/sugarcubes/self-update',
    '/sugarcubes/self-update/check',
  ]);
  expect(fixture.requests[1]?.body).toEqual({ force: false });
  expect(source?.read()?.status).toEqual({ state: 'up-to-date' });
});

test('never competes with a host that serves the updates protocol', () => {
  const host = new HostDescriptionState();
  const updates = new UpdateSourceSlot();
  const fixture = backend([state()]);
  const declared = DeclaredHost.read({ protocols: [HOST_PROTOCOLS.updates], capabilities: [] });
  expect(declared).not.toBeNull();
  if (declared) host.settle(declared);
  attachSelfUpdateWhenUnhosted({ host, updates, transport: fixture.transport, report: () => {} });
  expect(updates.read()).toBeNull();
  expect(fixture.requests).toEqual([]);
});

test('follows pushed states in revision order and applies the ready release', async () => {
  const host = new HostDescriptionState();
  host.settle(DeclaredHost.standalone);
  const updates = new UpdateSourceSlot();
  const fixture = backend([
    state({ state: 'ready', availableVersion: '0.16.0', revision: 3 }),
    state({ state: 'ready', availableVersion: '0.16.0', revision: 3 }),
    state({ state: 'scheduled', availableVersion: '0.16.0', revision: 4 }),
  ]);
  attachSelfUpdateWhenUnhosted({ host, updates, transport: fixture.transport, report: () => {} });
  await flush();
  const source = updates.read();
  fixture.push(state({ state: 'checking', revision: 2 }));
  expect(source?.read()?.status).toEqual({ state: 'ready', version: '0.16.0' });
  await expect(source?.apply('now')).resolves.toEqual({ accepted: true });
  expect(fixture.requests.at(-1)).toEqual({
    method: 'POST',
    path: '/sugarcubes/self-update/install',
    body: { version: '0.16.0' },
  });
  expect(source?.read()?.status).toEqual({ state: 'restart-comfyui', version: '0.16.0' });
  await expect(source?.apply('now')).resolves.toEqual({ accepted: false, reason: 'not-ready' });
});

/** What a backend answers before any page has asked it to check. */
const restartedAndIdle = state({
  currentVersion: '1.1.0',
  state: 'idle',
  lastCheckedAt: null,
  revision: 1,
  lifetime: RESTARTED_BACKEND,
});

test('a restarted backend replaces the state a page holds at a higher revision', async () => {
  const { fixture, shown } = await standalonePage([
    heldBeforeRestart,
    heldBeforeRestart,
    restartedAndIdle,
    { ...restartedAndIdle, state: 'checking', revision: 2 },
  ]);
  expect(shown()).toEqual(['1.0.0', 'restart-comfyui']);
  fixture.reconnect();
  await flush();
  expect(shown()).toEqual(['1.1.0', 'checking']);
  fixture.push({
    ...restartedAndIdle,
    state: 'up-to-date',
    lastCheckedAt: RESTARTED_BACKEND + 900,
    revision: 3,
  });
  expect(shown()).toEqual(['1.1.0', 'up-to-date']);
});

test('after a reconnect the page asks the backend it reached for a background check', async () => {
  const { fixture, shown } = await standalonePage([
    heldBeforeRestart,
    heldBeforeRestart,
    restartedAndIdle,
    { ...restartedAndIdle, state: 'checking', revision: 2 },
  ]);
  const before = fixture.requests.length;
  fixture.reconnect();
  await flush();
  expect(fixture.requests.slice(before)).toEqual([
    { method: 'GET', path: '/sugarcubes/self-update', body: undefined },
    { method: 'POST', path: '/sugarcubes/self-update/check', body: { force: false } },
  ]);
  // An idle backend checks only when a page asks, and the page offers no check while it waits.
  expect(shown()).toEqual(['1.1.0', 'checking']);
});

test('a manual check alone shows the restarted backend to a page that saw no reconnect', async () => {
  const { source, shown } = await standalonePage([
    heldBeforeRestart,
    heldBeforeRestart,
    state({ currentVersion: '1.1.0', state: 'checking', revision: 3, lifetime: RESTARTED_BACKEND }),
  ]);
  await expect(source.check()).resolves.toEqual({ accepted: true });
  expect(shown()).toEqual(['1.1.0', 'checking']);
});

test('a delayed reply from the backend that was replaced changes nothing', async () => {
  const { fixture, shown } = await standalonePage([
    heldBeforeRestart,
    heldBeforeRestart,
    state({ currentVersion: '1.1.0', revision: 1, lifetime: RESTARTED_BACKEND }),
  ]);
  fixture.reconnect();
  await flush();
  fixture.push(state({ currentVersion: '1.0.0', revision: 9, lifetime: FIRST_BACKEND }));
  expect(shown()).toEqual(['1.1.0', 'up-to-date']);
  fixture.push(
    state({ currentVersion: '1.1.0', state: 'checking', revision: 2, lifetime: RESTARTED_BACKEND }),
  );
  expect(shown()).toEqual(['1.1.0', 'checking']);
});

test('within one backend lifetime an equal or older revision is ignored', async () => {
  const current = { currentVersion: '1.1.0', lifetime: RESTARTED_BACKEND };
  const { fixture, shown } = await standalonePage([
    state({ ...current, state: 'checking', revision: 3 }),
    state({ ...current, state: 'checking', revision: 3 }),
  ]);
  fixture.push(state({ ...current, state: 'failed', failure: 'check', revision: 2 }));
  fixture.push(state({ ...current, state: 'failed', failure: 'check', revision: 3 }));
  expect(shown()).toEqual(['1.1.0', 'checking']);
  fixture.push(state({ ...current, revision: 4 }));
  expect(shown()).toEqual(['1.1.0', 'up-to-date']);
});

test('a backend that names no lifetime keeps revision order and a change of backend is followed', async () => {
  const { fixture, shown } = await standalonePage([
    state({ currentVersion: '1.1.0', revision: 5, lifetime: RESTARTED_BACKEND }),
    state({ currentVersion: '1.1.0', revision: 5, lifetime: RESTARTED_BACKEND }),
  ]);
  fixture.push(state({ currentVersion: '1.0.0', state: 'checking', revision: 1 }));
  expect(shown()).toEqual(['1.0.0', 'checking']);
  fixture.push(state({ currentVersion: '1.0.0', state: 'failed', failure: 'check', revision: 1 }));
  expect(shown()).toEqual(['1.0.0', 'checking']);
  fixture.push(state({ currentVersion: '1.0.0', revision: 2 }));
  expect(shown()).toEqual(['1.0.0', 'up-to-date']);
  fixture.push(
    state({ currentVersion: '1.1.0', state: 'checking', revision: 1, lifetime: RESTARTED_BACKEND }),
  );
  expect(shown()).toEqual(['1.1.0', 'checking']);
});

test('reads the backend lifetime and rejects one that is not a whole number of milliseconds', () => {
  expect(decodeSelfUpdateState(state())?.lifetime).toBeNull();
  expect(decodeSelfUpdateState(state({ lifetime: null }))?.lifetime).toBeNull();
  expect(decodeSelfUpdateState(state({ lifetime: FIRST_BACKEND }))?.lifetime).toBe(FIRST_BACKEND);
  for (const lifetime of [-1, 1.5, '1800000000000', Number.MAX_SAFE_INTEGER + 1, {}])
    expect(decodeSelfUpdateState(state({ lifetime }))).toBeNull();
});

test('maps every folder the updater leaves alone to a plain reason', () => {
  const cases: [string, string][] = [
    ['git-checkout', 'git-checkout'],
    ['changed-files', 'local-changes'],
    ['not-registry-install', 'not-registry-install'],
    ['invalid-tracking', 'not-registry-install'],
    ['missing', 'not-registry-install'],
  ];
  for (const [backendReason, reason] of cases) {
    const decoded = decodeSelfUpdateState(
      state({ state: 'not-managed', notManaged: backendReason }),
    );
    expect(decoded && selfUpdateSnapshot(decoded)?.status).toEqual({ state: 'unmanaged', reason });
  }
});

test('reports a start that put the previous version back', () => {
  const decoded = decodeSelfUpdateState(
    state({
      notice: {
        kind: 'restored',
        reason: 'did-not-start',
        version: '0.16.0',
        fromVersion: '0.15.3',
        message: "SugarCubes 0.16.0 didn't start properly, so the previous version was put back.",
      },
    }),
  );
  const snapshot = decoded ? selfUpdateSnapshot(decoded) : null;
  expect(snapshot?.previousVersionRunning).toBe(true);
  expect(snapshot?.report).toEqual({
    version: '0.16.0',
    phase: 'start',
    causes: [
      { message: "SugarCubes 0.16.0 didn't start properly, so the previous version was put back." },
    ],
  });
});

test('rejects malformed states whole and refetches after a reconnect', async () => {
  for (const bad of [
    state({ schema: 2 }),
    state({ currentVersion: '../x' }),
    state({ revision: 0 }),
    state({ failure: 'boom' }),
    state({ state: 'ready', availableVersion: null }),
    state({ state: 'not-managed', notManaged: 'unknown' }),
  ]) {
    const decoded = decodeSelfUpdateState(bad);
    expect(decoded === null || selfUpdateSnapshot(decoded) === null).toBe(true);
  }
  const host = new HostDescriptionState();
  host.settle(DeclaredHost.standalone);
  const updates = new UpdateSourceSlot();
  const fixture = backend([state()]);
  const release = attachSelfUpdateWhenUnhosted({
    host,
    updates,
    transport: fixture.transport,
    report: () => {},
  });
  await flush();
  const before = fixture.requests.length;
  fixture.reconnect();
  expect(fixture.requests.length).toBe(before + 1);
  release();
  expect(updates.read()).toBeNull();
  expect(fixture.listening()).toBe(0);
});

test('a failing connection settles requests as unavailable and is reported', async () => {
  const reported: unknown[] = [];
  const host = new HostDescriptionState();
  host.settle(DeclaredHost.standalone);
  const updates = new UpdateSourceSlot();
  const transport: SelfUpdateTransport = {
    request: () => Promise.reject(new Error('offline')),
    subscribe: () => () => {},
    subscribeReconnect: () => () => {},
  };
  attachSelfUpdateWhenUnhosted({
    host,
    updates,
    transport,
    report: (error) => reported.push(error),
  });
  await expect(updates.read()?.check()).resolves.toEqual({
    accepted: false,
    reason: 'unavailable',
  });
  expect(reported.length).toBeGreaterThan(0);
});

test('adapts the ComfyUI api object and its websocket event detail', async () => {
  const listeners = new Map<string, (event: unknown) => void>();
  const api = {
    fetchApi: (path: string, init: RequestInit) =>
      Promise.resolve({ status: 200, json: () => Promise.resolve({ path, init }) }),
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      listeners.set(type, listener),
    removeEventListener: (type: string) => listeners.delete(type),
  };
  const transport = comfySelfUpdateTransport(api);
  expect(comfySelfUpdateTransport({})).toBeNull();
  const reply = await transport?.request('POST', '/sugarcubes/self-update/check', { force: true });
  expect(reply?.status).toBe(200);
  const received: unknown[] = [];
  const release = transport?.subscribe((payload) => received.push(payload));
  listeners.get('sugarcubes.self_update')?.({ detail: { revision: 9 } });
  expect(received).toEqual([{ revision: 9 }]);
  release?.();
  expect(listeners.has('sugarcubes.self_update')).toBe(false);
});

test('names the release source a check could not reach in the report', () => {
  const decoded = decodeSelfUpdateState(
    state({
      state: 'ready',
      availableVersion: '0.16.0',
      uncheckedSources: [
        {
          source: 'registry',
          message: "Couldn't reach the Comfy Registry, so this check used GitHub releases only.",
        },
      ],
    }),
  );
  const snapshot = decoded ? selfUpdateSnapshot(decoded) : null;
  expect(snapshot?.status).toEqual({ state: 'ready', version: '0.16.0' });
  expect(snapshot?.report).toEqual({
    version: '0.15.3',
    phase: 'check',
    causes: [
      { message: "Couldn't reach the Comfy Registry, so this check used GitHub releases only." },
    ],
  });
  expect(decodeSelfUpdateState(state({ uncheckedSources: [{ source: 'registry' }] }))).toBeNull();
});
