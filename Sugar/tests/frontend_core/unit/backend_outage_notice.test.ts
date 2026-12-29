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
/** Prove the person is told when the host's ComfyUI stops and is the one who starts it again. */
import { expect, jest, test } from '@jest/globals';
import { BackendOutageNotice } from '../../../frontend/comfyui/ui/core/backend/BackendOutageNotice.js';
import { HostBackendLink } from '../../../frontend/comfyui/ui/core/backend/HostBackendLink.js';

const SESSION = 'session-0123456789abcdef';

function fixture(
  answer: boolean | Promise<boolean> = true,
  capabilities = { reload: false, restart: false },
) {
  const shown: string[] = [];
  const confirm = jest.fn(async (title: string, _message: string, agree: string) => {
    shown.push(`ask ${title} / ${agree}`);
    return answer;
  });
  const notice = new BackendOutageNotice({
    confirm,
    toast: (severity, summary) => void shown.push(`${severity} ${summary}`),
    standingToast: (severity, summary, detail) => {
      shown.push(`lasting ${severity} ${summary}: ${detail}`);
      return () => void shown.push(`withdrawn ${summary}: ${detail}`);
    },
    report: (error) => void shown.push(`error ${String(error)}`),
  });
  let receive: ((value: unknown) => void) | null = null;
  const sent: unknown[] = [];
  const link = new HostBackendLink(
    {
      session: SESSION,
      send: (message) => void sent.push(message),
      subscribe: (listener) => {
        receive = listener;
        return () => (receive = null);
      },
    },
    notice,
    (error) => void shown.push(`error ${String(error)}`),
    capabilities,
  );
  link.start();
  const envelope = { protocol: 'sugarcubes.backend', version: 1, session: SESSION };
  const host = (revision: number, status: string) =>
    receive?.({ ...envelope, type: 'state', revision, status });
  const settle = async () => {
    for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
  };
  return { notice, link, shown, sent, host, envelope, settle, confirm };
}

test('a running backend says nothing, and the page asks the host once to watch it', () => {
  const f = fixture();
  f.host(0, 'running');
  expect(f.sent).toEqual([{ ...f.envelope, type: 'watch' }]);
  expect(f.shown).toEqual([]);
  expect(f.notice.canRestart).toBe(false);
});

test('a stopped backend is offered for restart, restarted on a yes and welcomed back', async () => {
  const f = fixture(true);
  f.host(1, 'stopped');
  // The host is still clearing up what ended; the question follows as soon as it can restart.
  expect(f.shown).toEqual([]);
  f.host(2, 'retry-ready');
  expect(f.notice.canRestart).toBe(true);
  await f.settle();
  expect(f.shown).toEqual(['ask ComfyUI stopped / Restart ComfyUI']);
  expect(f.sent.at(-1)).toEqual({ ...f.envelope, type: 'retry', revision: 2 });
  expect(f.notice.canRestart).toBe(false);
  f.host(3, 'retrying');
  f.host(4, 'running');
  expect(f.shown.slice(-2)).toEqual([
    'info Restarting ComfyUI…',
    'success ComfyUI is running again',
  ]);
});

test('a restart that brings no ComfyUI back says so, until ComfyUI has run again', async () => {
  const f = fixture(false);
  f.host(1, 'stopped');
  f.host(2, 'retry-ready');
  await f.settle();
  f.notice.restart();
  f.host(3, 'retrying');
  f.host(4, 'stopped');
  f.host(5, 'retry-ready');
  await f.settle();
  expect(f.shown.slice(-2)).toEqual([
    'ask ComfyUI did not start / Restart ComfyUI',
    'lasting warn ComfyUI did not start: Choose Restart ComfyUI in the application menu when you want it back.',
  ]);
  f.notice.restart();
  f.host(6, 'retrying');
  f.host(7, 'running');
  f.host(8, 'stopped');
  f.host(9, 'retry-ready');
  await f.settle();
  expect(f.shown.slice(-2)).toEqual([
    'ask ComfyUI stopped / Restart ComfyUI',
    'lasting warn ComfyUI stopped: Choose Restart ComfyUI in the application menu when you want it back.',
  ]);
});

test('declining leaves ComfyUI stopped and the restart in the application menu', async () => {
  const f = fixture(false);
  f.host(1, 'retry-ready');
  await f.settle();
  expect(f.sent).toHaveLength(1);
  expect(f.shown.at(-1)).toBe(
    'lasting warn ComfyUI stopped: Choose Restart ComfyUI in the application menu when you want it back.',
  );
  expect(f.notice.canRestart).toBe(true);
  f.notice.restart();
  f.notice.restart();
  expect(f.sent.slice(1)).toEqual([{ ...f.envelope, type: 'retry', revision: 1 }]);
});

test('an answer given after the backend moved on restarts nothing', async () => {
  let answer: (value: boolean) => void = () => undefined;
  const f = fixture(new Promise<boolean>((resolve) => (answer = resolve)));
  f.host(1, 'retry-ready');
  f.host(2, 'retrying');
  answer(true);
  await f.settle();
  expect(f.sent).toHaveLength(1);
});

test('repeated, stale, malformed and foreign states are ignored', async () => {
  const f = fixture(false);
  f.host(2, 'retry-ready');
  f.host(2, 'retry-ready');
  f.host(1, 'stopped');
  f.host(3, 'exploded');
  await f.settle();
  expect(f.confirm).toHaveBeenCalledTimes(1);
  f.link.dispose();
  f.host(9, 'running');
  expect(f.shown.filter((line) => line.startsWith('success'))).toEqual([]);
});

test('only the newest state stands: an earlier notice or open question is withdrawn', async () => {
  let ask: { resolve(value: boolean): void; withdrawn: AbortSignal } | null = null;
  const shown: string[] = [];
  const notice = new BackendOutageNotice({
    confirm: (title, _message, _agree, withdrawn) =>
      new Promise<boolean>((resolve) => {
        shown.push(`ask ${title}`);
        ask = { resolve, withdrawn };
        withdrawn.addEventListener('abort', () => {
          shown.push('question withdrawn');
          resolve(false);
        });
      }),
    toast: (severity, summary) => void shown.push(`${severity} ${summary}`),
    standingToast: (_severity, _summary, detail) => {
      shown.push(`standing ${detail}`);
      return () => void shown.push(`withdrawn ${detail}`);
    },
    report: (error) => void shown.push(`error ${String(error)}`),
  });
  const retry = jest.fn(() => true);
  notice.state({ status: 'stopped', revision: 1 }, retry, { reload: null, restart: null });
  notice.state({ status: 'retry-ready', revision: 2 }, retry, { reload: null, restart: null });
  expect(shown).toEqual(['ask ComfyUI stopped']);
  // ComfyUI comes back by another road while the question is still open.
  notice.state({ status: 'running', revision: 3 }, retry, { reload: null, restart: null });
  for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
  expect(shown.slice(1)).toEqual(['question withdrawn', 'success ComfyUI is running again']);
  expect(retry).not.toHaveBeenCalled();
  expect(ask).not.toBeNull();
  // A declined offer leaves its reminder standing until the state moves on.
  notice.state({ status: 'retry-ready', revision: 4 }, retry, { reload: null, restart: null });
  (ask as unknown as { resolve(value: boolean): void }).resolve(false);
  for (let turn = 0; turn < 4; turn += 1) await Promise.resolve();
  notice.state({ status: 'retrying', revision: 5 }, retry, { reload: null, restart: null });
  expect(shown.slice(3)).toEqual([
    'ask ComfyUI stopped',
    'standing Choose Restart ComfyUI in the application menu when you want it back.',
    'withdrawn Choose Restart ComfyUI in the application menu when you want it back.',
    'info Restarting ComfyUI…',
  ]);
});

test('a running attached backend only offers frontend reload, tied to session and revision', () => {
  const f = fixture(true, { reload: true, restart: false });
  f.host(0, 'running');
  expect(f.notice.canReload).toBe(true);
  expect(f.notice.canRestart).toBe(false);
  f.notice.reload();
  expect(f.sent.at(-1)).toEqual({ ...f.envelope, version: 2, type: 'reload', revision: 0 });
  f.host(1, 'stopped');
  expect(f.notice.canReload).toBe(false);
  f.notice.reload();
  f.notice.restart();
  expect(f.sent).toHaveLength(2);
});
test('a confirmed owned restart sends one command and reuses recovery without asking twice', async () => {
  const f = fixture(true, { reload: true, restart: true });
  f.host(1, 'running');
  f.notice.restart();
  f.notice.restart();
  await f.settle();
  expect(f.sent.slice(1)).toEqual([
    { ...f.envelope, version: 2, type: 'restart', revision: 1, scope: 'owned' },
  ]);
  expect(f.notice.canRestart).toBe(false);
  f.host(2, 'stopped');
  f.host(3, 'retry-ready');
  await f.settle();
  expect(f.confirm).toHaveBeenCalledTimes(1);
  expect(f.sent.at(-1)).toEqual({ ...f.envelope, type: 'retry', revision: 3 });
  f.host(4, 'retrying');
  f.host(5, 'running');
  expect(f.notice.canRestart).toBe(true);
  expect(f.shown.join(' ')).not.toContain('ComfyUI stopped');
  f.link.dispose();
  expect(f.notice.canRestart).toBe(false);
  expect(f.notice.canReload).toBe(false);
});
test('declining or retiring a running restart confirmation never authorizes shutdown', async () => {
  for (const outcome of ['declined', 'closed', 'changed']) {
    const f = fixture(outcome !== 'declined', { reload: false, restart: true });
    f.host(2, 'running');
    f.notice.restart();
    if (outcome === 'closed') f.link.dispose();
    if (outcome === 'changed') f.host(3, 'stopped');
    await f.settle();
    expect(f.sent).toHaveLength(1);
    expect(f.notice.canReload).toBe(false);
  }
});

test('a restart may take as long as ComfyUI needs to stop, and is asked for once', async () => {
  jest.useFakeTimers();
  try {
    const f = fixture(true, { reload: true, restart: true });
    f.host(1, 'running');
    f.notice.restart();
    await f.settle();
    await jest.advanceTimersByTimeAsync(600_000);
    expect(f.shown).toEqual(['ask Restart ComfyUI? / Restart ComfyUI']);
    expect(f.notice.canRestart).toBe(false);
    f.host(2, 'stopped');
    f.host(3, 'retry-ready');
    await f.settle();
    expect(f.confirm).toHaveBeenCalledTimes(1);
    expect(f.sent.at(-1)).toEqual({ ...f.envelope, type: 'retry', revision: 3 });
  } finally {
    jest.useRealTimers();
  }
});

test('a restart the host refuses is told at once and cannot authorize a later outage', async () => {
  const f = fixture(true, { reload: true, restart: true });
  f.host(1, 'running');
  f.notice.restart();
  await f.settle();
  // The host answers a refused restart by stating again that ComfyUI runs.
  f.host(2, 'running');
  expect(f.shown.at(-1)).toBe('warn ComfyUI was not restarted');
  expect(f.notice.canRestart).toBe(true);
  f.host(3, 'retry-ready');
  await f.settle();
  expect(f.confirm).toHaveBeenCalledTimes(2);
});
