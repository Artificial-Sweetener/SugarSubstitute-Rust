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
/** Safeguard native generation commands and settings before replacing their presentation. */
import { graphShell } from '../support/GraphShell.js';
import { jest } from '@jest/globals';
import { ComfyGenerationAdapter } from '../../../frontend/comfyui/ui/surface/frame/ComfyGenerationAdapter.js';

import { ComfyQueueActions } from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueActions.js';

afterEach(() => document.body.replaceChildren());

/** Mount the host-owned run controls without depending on a Nodes renderer. */
function fixture() {
  const native = document.createElement('div');
  native.className = 'actionbar-container';
  const run = document.createElement('button');
  run.textContent = 'Run';
  const group = document.createElement('div');
  group.className = 'queue-button-group';
  group.append(run);
  const cancel = document.createElement('button');
  cancel.setAttribute('aria-label', 'Cancel current run');
  cancel.disabled = true;
  const batch = document.createElement('div');
  batch.className = 'batch-count';
  native.append(batch, group, cancel);
  graphShell().append(native);
  const execute = jest.fn<(id: string) => Promise<void>>().mockResolvedValue(undefined);
  const queueSettings = { batchCount: 1, mode: 'disabled', $subscribe: () => () => undefined };
  const calls: string[] = [];
  const api = {
    interrupt: jest.fn(async (_prompt: string | null) => {
      calls.push('interrupt');
    }),
    fetchApi: jest.fn(async (route: string, _options?: RequestInit) => {
      calls.push(route);
      return { ok: true } as Response;
    }),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  };
  const app = { extensionManager: { queueSettings, command: { execute } }, api };
  const stopped = jest.fn<() => Promise<void>>().mockResolvedValue(undefined);
  return {
    native,
    run,
    group,
    cancel,
    batch,
    execute,
    queueSettings,
    app,
    api,
    calls,
    actions: new ComfyQueueActions(
      api,
      app,
      () => undefined,
      undefined,
      async () => {
        calls.push('stop sending');
        await stopped();
      },
    ),
    stopped,
  };
}

test('generation uses the native batch setting and canonical host command', async () => {
  const host = fixture();
  const adapter = new ComfyGenerationAdapter(document, host.app, host.actions);
  adapter.setBatch(3);
  expect(host.queueSettings.batchCount).toBe(3);
  await adapter.generate();
  expect(host.execute.mock.calls).toEqual([['Comfy.QueuePrompt']]);
  expect(adapter.read().batch).toBe(3);
});

test('Generate follows the native Run button, not the batch count steppers mounted before it', () => {
  const host = fixture();
  // Comfy mounts the batch count, with its stepper buttons, inside the group ahead of Run.
  const stepper = document.createElement('button');
  stepper.textContent = 'Increment';
  host.batch.append(stepper);
  host.group.prepend(host.batch);
  host.run.dataset.testid = 'queue-button';
  const adapter = new ComfyGenerationAdapter(document, host.app, host.actions);
  expect(adapter.read().generateEnabled).toBe(true);
  host.run.disabled = true;
  expect(adapter.read().generateEnabled).toBe(false);
  // A host that does not mark Run is read by position: the first button outside the batch count.
  delete host.run.dataset.testid;
  expect(adapter.read().generateEnabled).toBe(false);
  host.run.disabled = false;
  expect(adapter.read().generateEnabled).toBe(true);
});

test('skip interrupts only; cancel stops the loop, keeps the mode and clears pending before interrupting', async () => {
  const host = fixture();
  host.cancel.disabled = false;
  host.queueSettings.mode = 'instant-running';
  const adapter = new ComfyGenerationAdapter(document, host.app, host.actions);
  await adapter.skip();
  expect(host.calls).toEqual(['interrupt']);
  expect(host.api.interrupt).toHaveBeenCalledWith(null);
  expect(host.queueSettings.mode).toBe('instant-running');
  host.calls.length = 0;
  await adapter.cancel();
  // Continuous stays chosen; only its running loop stops.
  expect(host.queueSettings.mode).toBe('instant-idle');
  expect(adapter.read().mode).toBe('continuous');
  expect(host.calls).toEqual(['stop sending', '/queue', 'interrupt']);
  expect(host.api.fetchApi).toHaveBeenCalledWith(
    '/queue',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ clear: true }),
    }),
  );
  // ComfyUI's interrupt and clear commands show toasts; Skip and Stop never run them.
  expect(host.execute).not.toHaveBeenCalled();
});

test('cancel stops a continuous loop between two of its runs, with nothing running', async () => {
  const host = fixture();
  // The queue is empty for a moment between runs: ComfyUI's own cancel is disabled.
  host.cancel.disabled = true;
  host.queueSettings.mode = 'instant-running';
  const adapter = new ComfyGenerationAdapter(document, host.app, host.actions);
  expect(adapter.read().cancelEnabled).toBe(true);
  await adapter.cancel();
  expect(host.queueSettings.mode).toBe('instant-idle');
  expect(adapter.read()).toMatchObject({
    mode: 'continuous',
    looping: false,
    cancelEnabled: false,
  });
});

test('continuous generation is the ComfyUI instant mode: Generate starts the loop and stops it', async () => {
  const host = fixture();
  const adapter = new ComfyGenerationAdapter(document, host.app, host.actions);
  expect(adapter.read().mode).toBe('generate');
  adapter.setMode('continuous');
  expect(host.queueSettings.mode).toBe('instant-idle');
  expect(adapter.read()).toMatchObject({ mode: 'continuous', looping: false });
  await adapter.generate();
  expect(host.queueSettings.mode).toBe('instant-running');
  expect(host.execute.mock.calls).toEqual([['Comfy.QueuePrompt']]);
  expect(adapter.read().looping).toBe(true);
  // A press while the loop runs stops it and queues nothing more.
  await adapter.generate();
  expect(host.queueSettings.mode).toBe('instant-idle');
  expect(host.execute.mock.calls).toHaveLength(1);
  adapter.setMode('generate');
  expect(host.queueSettings.mode).toBe('disabled');
});

test('missing host controls fail closed and native visibility is restored on disposal', () => {
  const host = fixture();
  const adapter = new ComfyGenerationAdapter(document, host.app, host.actions);
  adapter.read();
  expect(host.batch.hasAttribute('data-sc-generation-native')).toBe(true);
  expect(host.group.hasAttribute('data-sc-generation-native')).toBe(true);
  expect(adapter.read().skipEnabled).toBe(false);
  adapter.dispose();
  expect(host.native.querySelector('[data-sc-generation-native]')).toBeNull();
  const absent = new ComfyGenerationAdapter(document, {}, host.actions);
  expect(absent.read().generateEnabled).toBe(false);
  expect(() => absent.setBatch(2)).toThrow();
});

test('batch validation clamps finite counts and rejects invalid values', () => {
  const host = fixture();
  const adapter = new ComfyGenerationAdapter(document, host.app, host.actions);
  adapter.setBatch(2000);
  expect(host.queueSettings.batchCount).toBe(999);
  adapter.setBatch(0);
  expect(host.queueSettings.batchCount).toBe(1);
  expect(() => adapter.setBatch(Number.NaN)).toThrow();
});

test('cancel ends what a press is still sending before it clears the queue, and interrupts once', async () => {
  const host = fixture();
  let release: () => void = () => undefined;
  const admission = new Promise<void>((resolve) => {
    release = resolve;
  });
  host.execute.mockImplementation(async (id) => {
    if (id === 'Comfy.QueuePrompt') await admission;
  });
  host.stopped.mockReturnValue(admission);
  const adapter = new ComfyGenerationAdapter(document, host.app, host.actions);
  const submitting = adapter.generate();
  expect(adapter.read().cancelEnabled).toBe(true);
  const canceling = adapter.cancel();
  expect(adapter.read().generateEnabled).toBe(false);
  await adapter.generate();
  expect(host.execute.mock.calls).toEqual([['Comfy.QueuePrompt']]);
  expect(host.calls).toEqual(['stop sending']);
  release();
  await Promise.all([submitting, canceling]);
  expect(host.execute.mock.calls).toEqual([['Comfy.QueuePrompt']]);
  expect(host.calls).toEqual(['stop sending', '/queue', 'interrupt']);
});

test('host action failures propagate and release the admission barrier', async () => {
  const host = fixture();
  const failure = new Error('submission rejected');
  host.execute.mockRejectedValueOnce(failure);
  const adapter = new ComfyGenerationAdapter(document, host.app, host.actions);
  await expect(adapter.generate()).rejects.toBe(failure);
  expect(adapter.read().cancelEnabled).toBe(false);
  host.cancel.disabled = false;
  host.api.fetchApi.mockRejectedValueOnce(failure);
  await expect(adapter.cancel()).rejects.toBe(failure);
  expect(adapter.read().generateEnabled).toBe(true);
});

test('row cancellation keeps the continuous loop and sends only the selected job request', async () => {
  const host = fixture();
  host.cancel.disabled = false;
  host.queueSettings.mode = 'instant-running';
  const adapter = new ComfyGenerationAdapter(document, host.app, host.actions);
  await host.actions.cancel('waiting');
  await host.actions.cancel('running');
  expect(host.calls).toEqual(['/jobs/waiting/cancel', '/jobs/running/cancel']);
  expect(adapter.read().looping).toBe(true);
  expect(host.execute).not.toHaveBeenCalled();
});

test('one generation subscription follows only its active bar through replacement', async () => {
  const host = fixture();
  const adapter = new ComfyGenerationAdapter(document, host.app, host.actions);
  const changed = jest.fn();
  const release = adapter.subscribe(changed);
  try {
    const replacement = host.native.cloneNode(true);
    host.native.replaceWith(replacement);
    await Promise.resolve();
    expect(changed).toHaveBeenCalledTimes(1);
    document.body.append(host.native);
    host.run.disabled = true;
    await Promise.resolve();
    expect(changed).toHaveBeenCalledTimes(1);
    release();
    replacement.appendChild(document.createElement('button'));
    await Promise.resolve();
    expect(changed).toHaveBeenCalledTimes(1);
  } finally {
    adapter.dispose();
  }
});
