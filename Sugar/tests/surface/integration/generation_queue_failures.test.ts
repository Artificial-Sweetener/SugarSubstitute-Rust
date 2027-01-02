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
/** Prove a person hears once about a queue request that failed, and never about a read they did not ask for. */
import { afterEach, expect, jest, test } from '@jest/globals';
import { ComfyQueueActions } from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueActions.js';
import type { ComfyQueueApi } from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';
import { GenerationQueueController } from '../../../frontend/comfyui/ui/surface/frame/queue/GenerationQueueController.js';

const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 80; turn += 1) await Promise.resolve();
};

/** A queue holding one waiting job on a ComfyUI that can stop answering. */
async function queue() {
  let answering = true;
  const refused = new Set<string>();
  const listeners = new Map<string, Set<(event: Event) => void>>();
  const asked: string[] = [];
  const showPending = jest.fn();
  const waiting = { id: 'wait', status: 'pending', create_time: 1 };
  const api: ComfyQueueApi = {
    fetchApi: async (route) => {
      asked.push(route);
      if (!answering) throw new TypeError('Failed to fetch');
      const body = route.startsWith('/jobs?status=in_progress')
        ? { jobs: [waiting] }
        : route.startsWith('/jobs?')
          ? { jobs: [] }
          : route === '/queue'
            ? {
                queue_running: [],
                queue_pending: [
                  [
                    1,
                    waiting.id,
                    {},
                    { sugarcubes_output_saving: { workflow_name: 'Shot ' + waiting.id } },
                  ],
                ],
              }
            : {};
      const ok = ![...refused].some((part) => route.includes(part));
      return { ok, status: ok ? 200 : 500, json: async () => body } as Response;
    },
    addEventListener: (type, listener) =>
      void listeners.set(type, (listeners.get(type) ?? new Set()).add(listener)),
    removeEventListener: (type, listener) => void listeners.get(type)?.delete(listener),
  };
  const notify = jest.fn();
  const diagnose = jest.fn();
  const app = {
    extensionManager: { setting: { get: () => undefined, set: async () => undefined } },
  };
  const controller: GenerationQueueController = new GenerationQueueController({
    document,
    app,
    api,
    actions: new ComfyQueueActions(api, app, () => controller.refresh()),
    progress: { readActive: () => null, subscribe: () => () => undefined },
    activeWorkflowShown: () => false,
    useSeeds: async () => undefined,
    showPending,
    confirm: async () => true,
    notify,
    diagnose,
  });
  await settle();
  const button = document.body.appendChild(document.createElement('button'));
  button.setAttribute('data-sc-generation-queue', '');
  return {
    controller,
    notify,
    diagnose,
    showPending,
    asked,
    waiting,
    open: () => button.click(),
    refuse: (part: string) => refused.add(part),
    stopAnswering: () => {
      answering = false;
    },
    raise: (type: string, detail: unknown) => {
      for (const listener of listeners.get(type) ?? []) listener(new CustomEvent(type, { detail }));
    },
  };
}

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
});

test('losing ComfyUI shows nothing: its reads fail unasked and are only diagnosed', async () => {
  const host = await queue();
  host.stopAnswering();
  host.raise('status', null);
  host.raise('execution_interrupted', {});
  await settle();
  expect(host.notify).not.toHaveBeenCalled();
  expect(host.diagnose.mock.calls).toEqual([[new TypeError('Failed to fetch')]]);
  host.controller.dispose();
});

test('a refused cancel is told once, in its own words', async () => {
  const host = await queue();
  host.open();
  host.refuse('cancel');
  document.querySelector<HTMLElement>('.sc-generation-queue-row-action')?.click();
  await settle();
  expect(host.notify.mock.calls).toEqual([
    ['error', 'Job not cancelled', expect.stringContaining('500')],
  ]);
  expect(host.diagnose).toHaveBeenCalledTimes(1);
  host.controller.dispose();
});

test('a closed queue counts waiting scenes without downloading their workflows and names them on opening', async () => {
  const host = await queue();
  try {
    const downloads = () => host.asked.filter((route) => route === '/queue');
    for (let i = 1; i <= 100; i++) {
      host.waiting.id = String(i);
      await host.controller.refresh();
    }
    expect(host.showPending).toHaveBeenLastCalledWith(1);
    expect(downloads()).toHaveLength(0);
    host.open();
    await settle();
    expect(downloads()).toHaveLength(1);
    expect(document.body.textContent).toContain('Shot 100');
    host.open();
    host.waiting.id = '101';
    await host.controller.refresh();
    expect(downloads()).toHaveLength(1);
    host.open();
    await settle();
    expect(downloads()).toHaveLength(2);
    expect(document.body.textContent).toContain('Shot 101');
  } finally {
    host.controller.dispose();
  }
});
