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
/** The Substitute frame shows a run's progress and outcome itself, so Comfy's queue notices are hidden in it. */
import { afterEach, expect, test } from '@jest/globals';
import { substituteFrameCss } from '../../../frontend/comfyui/ui/surface/frame/SubstituteFrameStyles.js';
import { ComfyQueueNotifications } from '../../../frontend/comfyui/ui/core/ComfyQueueNotifications.js';
import { ComfySceneErrorPresentation } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfySceneErrorPresentation.js';

afterEach(() => {
  document.documentElement.removeAttribute('data-sc-substitute-frame');
  document.head.replaceChildren();
  document.body.replaceChildren();
});

/** Mount Comfy's queue notice host as its frontend renders it. */
function mountNotice(): HTMLElement {
  const style = document.createElement('style');
  style.textContent = substituteFrameCss;
  document.head.append(style);
  const host = document.createElement('div');
  host.className = 'flex justify-end';
  host.setAttribute('role', 'status');
  host.dataset.testid = 'queue-notification-banner';
  host.textContent = 'Job queued';
  document.body.append(host);
  return host;
}

test('no queue notice (queuing, queued, failed, completed) shows in the Substitute frame', () => {
  document.documentElement.setAttribute('data-sc-substitute-frame', '');
  expect(getComputedStyle(mountNotice()).display).toBe('none');
});

test('the browser keeps Comfy queue notices', () => {
  expect(getComputedStyle(mountNotice()).display).not.toBe('none');
});

function mountFailureBanner(queue: object) {
  const mount = document.createElement('div');
  mount.id = 'vue-app';
  Object.assign(mount, {
    __vue_app__: { config: { globalProperties: { $pinia: { _s: new Map([['queue', queue]]) } } } },
  });
  document.body.append(mount);
  const banner = mountNotice();
  const icon = document.createElement('i');
  icon.dataset.testid = 'notification-icon';
  const failure = 'icon-[lucide--circle-alert]';
  icon.className = failure;
  banner.append(icon);
  return { icon, failure, hidden: () => getComputedStyle(banner).display === 'none' };
}

function observedQueue() {
  const listeners = new Set<() => void>();
  const queue = {
    historyTasks: [] as { status: string; jobId: string; executionError?: unknown }[],
    $subscribe(listener: () => void, options: object) {
      expect(options).toEqual({ detached: true, flush: 'sync', deep: 1 });
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const { hidden } = mountFailureBanner(queue);
  const publish = (jobId: string, executionError?: unknown, status = 'failed') => {
    queue.historyTasks = [{ status, jobId, executionError }, ...queue.historyTasks];
    for (const update of listeners) update();
  };
  return { hidden, publish, listeners };
}

test('a queued failure can reach the scene notice before the execution event, exactly once', () => {
  const { hidden, publish } = observedQueue();
  const reports: unknown[] = [];
  const guard = new ComfySceneErrorPresentation(
    () => null,
    (id, detail) => {
      if (id === 'prompt:ordinary') return false;
      reports.push(detail);
      return true;
    },
  );
  guard.install(document);
  guard.watchQueue();
  const failure = (id: string) => ({ prompt_id: id, exception_message: 'Invalid expression' });
  const first = failure('first');
  const second = failure('second');
  publish('first', first);
  expect(hidden()).toBe(true);
  expect(reports).toEqual([first]);
  expect(guard.claim('prompt:first', first)).toBe(true);
  publish('second', second);
  expect(hidden()).toBe(true);
  publish('second', second);
  expect(guard.claim('prompt:second', second)).toBe(true);
  expect(reports).toEqual([first, second]);
  publish('ordinary', failure('ordinary'));
  expect(hidden()).toBe(false);
  publish('mismatch', failure('different'));
  expect(hidden()).toBe(false);
  publish('incomplete', { prompt_id: 'incomplete' });
  expect(hidden()).toBe(false);
  publish('stopped', failure('stopped'), 'cancelled');
  expect(hidden()).toBe(false);
  expect(reports).toEqual([first, second]);
  guard.dispose();
});

test('coalesced history and scene reports suppress duplicate banners in either arrival order', () => {
  const { hidden, publish, listeners } = observedQueue();
  const guard = new ComfySceneErrorPresentation(
    () => null,
    () => true,
  );
  guard.install(document);
  // Comfy's in-flight refresh consumes the next update internally, without an action callback.
  guard.handled('prompt:first');
  expect(hidden()).toBe(false);
  publish('first');
  expect(hidden()).toBe(true);
  publish('second');
  expect(hidden()).toBe(false);
  guard.handled('prompt:second');
  expect(hidden()).toBe(true);
  publish('ordinary');
  guard.handled('prompt:first');
  expect(hidden()).toBe(false);
  expect(listeners.size).toBe(1);
  guard.dispose();
  expect(listeners.size).toBe(0);
  publish('first');
  expect(hidden()).toBe(false);
});

test('only the reported scene owns delayed failure banners until the next unrelated failure', () => {
  interface Action {
    name: string;
    after(callback: () => void): void;
  }
  const listeners = new Set<(action: Action) => void>();
  const queue = {
    historyTasks: [] as { status: string; jobId: string }[],
    $onAction(listener: (action: Action) => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const refresh = () => {
    for (const listener of listeners) listener({ name: 'update', after: (callback) => callback() });
  };
  const { hidden, icon, failure } = mountFailureBanner(queue);
  const owner = new ComfyQueueNotifications(
    document,
    (job) => job === 'scene',
    () => {
      throw new Error('A history entry without diagnostics cannot report a failure.');
    },
  );
  expect(hidden()).toBe(false);
  queue.historyTasks.unshift({ status: 'failed', jobId: 'scene' });
  refresh();
  expect(hidden()).toBe(true);
  icon.className = 'icon-[lucide--check]';
  expect(hidden()).toBe(false);
  icon.className = failure;
  queue.historyTasks.unshift({ status: 'failed', jobId: 'unrelated' });
  refresh();
  expect(hidden()).toBe(false);
  queue.historyTasks.unshift({ status: 'cancelled', jobId: 'scene' });
  refresh();
  expect(hidden()).toBe(true);
  owner.dispose();
  expect(hidden()).toBe(false);
  expect(listeners.size).toBe(0);
});
