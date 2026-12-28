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
/** Safeguard canonical host actions and reversible frame preferences before replacing visuals. */
import { jest } from '@jest/globals';
import {
  SubstituteFrameMode,
  SUBSTITUTE_FRAME_SETTING,
} from '../../../frontend/comfyui/ui/surface/frame/SubstituteFrameMode.js';
import { ComfyFrameWorkflowAdapter } from '../../../frontend/comfyui/ui/surface/frame/ComfyFrameWorkflowAdapter.js';
import { workflowSessionId } from '../../../frontend/comfyui/ui/execution/domain/ExecutionIdentity.js';

test('frame mode defaults off, changes independently, and registers one preference', () => {
  const mode = new SubstituteFrameMode();
  let setting: { id: string; defaultValue: boolean; onChange(value: unknown): void } | null = null;
  mode.setup({
    ui: {
      settings: {
        addSetting: (value: typeof setting) => {
          setting = value;
        },
        getSettingValue: () => false,
      },
    },
  });
  expect(mode.enabled).toBe(false);
  expect(setting!.id).toBe(SUBSTITUTE_FRAME_SETTING);
  expect(setting!.defaultValue).toBe(false);
  let changes = 0;
  mode.subscribe(() => changes++);
  mode.setEnabled(true);
  mode.setEnabled(true);
  expect(changes).toBe(1);
  setting!.onChange(false);
  expect(mode.enabled).toBe(false);
});

test('the desktop taking the page is announced even while the browser preference already shows the frame', () => {
  const mode = new SubstituteFrameMode();
  mode.setEnabled(true);
  let changes = 0;
  mode.subscribe(() => changes++);
  mode.setDesktop(true);
  mode.setDesktop(true);
  expect(mode.desktop).toBe(true);
  expect(mode.enabled).toBe(true);
  expect(changes).toBe(1);
  mode.setDesktop(false);
  expect(mode.desktop).toBe(false);
  expect(changes).toBe(2);
});

test('activation and inactive close invoke the existing native handlers without changing the store', () => {
  const id = workflowSessionId('original');
  const sessions = [{ sessionId: id, title: '<literal>', path: 'original', generation: 0 }];
  const workflow = { path: 'original', isModified: true };
  const store = { openWorkflows: [workflow], activeWorkflow: null };
  const native = document.createElement('div');
  const button = document.createElement('button');
  const tab = document.createElement('div');
  tab.className = 'workflow-tab';
  const label = document.createElement('span');
  label.className = 'workflow-label';
  label.textContent = sessions[0]!.title;
  tab.append(label);
  button.append(tab);
  native.append(button);
  let activated = 0;
  let closed = 0;
  button.addEventListener('click', (event) => {
    if (event.button === 0) activated++;
  });
  tab.addEventListener('mouseup', (event) => {
    if (event.button === 1) closed++;
  });
  const adapter = new ComfyFrameWorkflowAdapter(
    { extensionManager: { workflow: store } },
    native,
    async () => null,
    () => workflow,
  );
  expect(adapter.read(sessions)[0]?.title).toBe('<literal>');
  adapter.activate(id, sessions);
  adapter.close(id, sessions);
  expect(activated).toBe(1);
  expect(closed).toBe(1);
  expect(store.activeWorkflow).toBe(null);
  store.openWorkflows = [{ ...workflow }];
  expect(adapter.read(sessions)).toEqual([]);
  expect(() => adapter.activate(id, sessions)).toThrow('action surface changed');
  expect(() => adapter.close(id, sessions)).toThrow('action surface changed');
  expect([activated, closed]).toEqual([1, 1]);
  store.openWorkflows = [workflow];
  native.replaceChildren();
  expect(() => adapter.close(id, sessions)).toThrow('action surface changed');
});

test.each([false, true])(
  'the tab menu preserves native actions and enables rename only for drafts (%s)',
  async (draft) => {
    const id = workflowSessionId('inactive');
    const workflow = {
      path: 'inactive',
      filename: 'inactive',
      fullFilename: 'inactive.json',
      isModified: false,
      isTemporary: draft,
      isPersisted: !draft,
    };
    const renameWorkflow = jest.fn(async () => undefined);
    const store = {
      openWorkflows: [workflow],
      activeWorkflow: null,
      workflows: [workflow],
      renameWorkflow,
      getWorkflowByPath: () => undefined,
    };
    const native = document.createElement('div');
    const tab = document.createElement('div');
    tab.className = 'workflow-tab';
    const label = document.createElement('span');
    label.className = 'workflow-label';
    label.textContent = 'Inactive';
    tab.append(label);
    native.append(tab);
    const appRoot = document.createElement('div');
    appRoot.id = 'vue-app';
    appRoot.append(native);
    document.body.append(appRoot);
    const menuSurface = document.createElement('div');
    menuSurface.setAttribute('role', 'menu');
    const command = jest.fn();
    const tree: Record<string, unknown> = { children: [] };
    const setOpen = jest.fn((open: boolean) => {
      tree.children = open
        ? [
            {
              type: { __name: 'ContextMenuContent' },
              el: menuSurface,
              children: [
                {
                  type: { __name: 'WorkflowActionsList' },
                  props: {
                    items: [
                      { id: 'rename', label: 'Rename', disabled: true, command },
                      { label: 'Duplicate', command },
                    ],
                  },
                },
              ],
            },
          ]
        : [];
    });
    Object.defineProperty(appRoot, '_vnode', {
      value: {
        type: { __name: 'WorkflowTab' },
        component: {
          props: { workflowOption: { workflow } },
          subTree: {
            type: { __name: 'ContextMenuRoot' },
            component: {
              provides: { [Symbol('ContextMenuRootContext')]: { onOpenChange: setOpen } },
              subTree: tree,
            },
          },
        },
      },
    });
    const adapter = new ComfyFrameWorkflowAdapter(
      { extensionManager: { workflow: store } },
      native,
      async () => 'Renamed',
      () => workflow,
    );
    const entries = await adapter.menu(
      id,
      [{ sessionId: id, path: 'inactive', title: 'Inactive', generation: 0 }],
      jest.fn(),
    );
    expect(entries.map((entry) => entry.label)).toEqual(['Rename', 'Duplicate']);
    expect(entries[0]?.disabled).toBe(!draft);
    entries[0]?.select?.();
    await Promise.resolve();
    if (draft) expect(renameWorkflow).toHaveBeenCalledWith(workflow, 'Renamed.json');
    else expect(renameWorkflow).not.toHaveBeenCalled();
    expect(store.activeWorkflow).toBeNull();
    expect(setOpen.mock.calls).toEqual([[true], [false]]);
    expect(document.documentElement.hasAttribute('data-sc-tab-menu-capture')).toBe(false);
    entries[1]?.select?.();
    expect(command).toHaveBeenCalledTimes(1);
    appRoot.remove();
  },
);

test('command delegation preserves asynchronous failures for the frame error boundary', async () => {
  const execute = jest.fn(async (id: string) => {
    if (id === 'Comfy.SaveWorkflow') throw new Error('save failed');
  });
  const adapter = new ComfyFrameWorkflowAdapter(
    { extensionManager: { workflow: { openWorkflows: [] }, command: { execute } } },
    document.createElement('div'),
    async () => null,
    () => null,
  );
  await adapter.command('Comfy.ShowSettingsDialog');
  expect(execute).toHaveBeenCalledWith('Comfy.ShowSettingsDialog');
  await expect(adapter.command('Comfy.SaveWorkflow')).rejects.toThrow('save failed');
});

/** Fail a capture that reports a workflow it could not read. */
const neverUnreadable = (error: unknown): never => {
  throw error;
};

test('closing the active tab serializes the current root after checking it and falls back for a primitive', async () => {
  const workflow = { filename: 'Draft' };
  const store = { openWorkflows: [workflow], activeWorkflow: workflow };
  const displayed = { serialize: () => ({ view: 'displayed' }) };
  const root = { serialize: () => ({ view: 'root' }) };
  const reads: unknown[] = [{}, root, false];
  const adapter = new ComfyFrameWorkflowAdapter(
    {
      extensionManager: { workflow: store },
      get rootGraph() {
        return reads.shift();
      },
      graph: displayed,
    },
    document.createElement('div'),
    async () => null,
    () => workflow,
  );
  expect((await adapter.snapshots([], neverUnreadable)).get(workflow)?.graphJson).toBe(
    '{"view":"root"}',
  );
  expect(reads).toEqual([false]);
  expect((await adapter.snapshots([], neverUnreadable)).get(workflow)?.graphJson).toBe(
    '{"view":"displayed"}',
  );
  expect(reads).toEqual([]);
});

test('closing one tab never loads a peer for reopen history', async () => {
  const workflow = { path: 'active', filename: 'Selected' };
  const peer = {
    path: 'other',
    load: async () => {
      throw new Error('Unexpected background read');
    },
  };
  const adapter = new ComfyFrameWorkflowAdapter(
    {
      extensionManager: { workflow: { activeWorkflow: workflow, openWorkflows: [peer, workflow] } },
      graph: { serialize: () => ({ text: 'last character!' }) },
    },
    document.createElement('div'),
    async () => null,
    () => workflow,
  );
  const sessionId = workflowSessionId('selected');
  const selected = await adapter.snapshots(
    [{ sessionId, path: 'active', title: 'Selected', generation: 0 }],
    neverUnreadable,
    sessionId,
  );
  expect([...selected.keys()]).toEqual([workflow]);
  expect(selected.get(workflow)?.graphJson).toContain('last character!');
});

test('a workflow that cannot be read is left out and named, and the others are kept', async () => {
  const kept = { path: 'kept', filename: 'Kept', content: '{"nodes":[]}' };
  const gone = { path: 'gone', load: () => Promise.reject(new Error('404 Not Found')) };
  const garbled = { path: 'garbled', content: '{"nodes":' };
  const adapter = new ComfyFrameWorkflowAdapter(
    { extensionManager: { workflow: { openWorkflows: [gone, garbled, kept] } } },
    document.createElement('div'),
    async () => null,
    () => null,
  );
  const unreadable = jest.fn();
  const captured = await adapter.snapshots([], unreadable);
  expect([...captured.keys()]).toEqual([kept]);
  expect(unreadable).toHaveBeenCalledTimes(1);
  expect(unreadable).toHaveBeenCalledWith(new Error('404 Not Found'));
});

test('a drop before an inactive tab moves only the reserved document despite an arriving peer', () => {
  const active = {},
    inactive = {},
    imported = {},
    peer = {};
  const reorderWorkflows = jest.fn();
  const store = { openWorkflows: [active, inactive], activeWorkflow: active, reorderWorkflows };
  const adapter = new ComfyFrameWorkflowAdapter(
    { extensionManager: { workflow: store } },
    document.createElement('div'),
    async () => null,
    () => null,
  );
  const place = adapter.placement(1);
  store.openWorkflows.push(imported, peer);
  place(imported);
  expect(reorderWorkflows.mock.calls).toEqual([[2, 1]]);
  place(active);
  store.openWorkflows.splice(1, 1, {});
  place(imported);
  expect(reorderWorkflows).toHaveBeenCalledTimes(1);
  expect(store.activeWorkflow).toBe(active);
});
