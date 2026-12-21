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
/** Reopen the tabs a checkpoint holds that Comfy did not, in the checkpoint's order. */
import { jest } from '@jest/globals';
import { ComfyDesktopDocuments } from '../../../frontend/comfyui/ui/workflow/infrastructure/ComfyDesktopDocuments.js';
import type { SessionEntry } from '../../../integrations/contracts/SessionCheckpointV2Protocol.generated.js';

function entry(id: string, name: string, path: string | null): SessionEntry {
  return {
    id,
    document: {
      graphJson: JSON.stringify({ nodes: [], extra: { name } }),
      graphRevision: 1,
      path,
      name,
      temporary: path === null,
      dirty: path === null,
      sourceIdentity: null,
      view: { x: 0, y: 0, scale: 1 },
      baselineGraphJson: null,
    },
  } as unknown as SessionEntry;
}

test('tabs Comfy did not reopen come back in the background, checkpoint tabs first and in order', () => {
  const saved = { path: 'workflows/saved.json' };
  const kept = { path: 'workflows/kept.json' };
  const known = new Map<string, object>([
    [saved.path, saved],
    [kept.path, kept],
  ]);
  const store = {
    openWorkflows: [kept],
    getWorkflowByPath: (path: string) => known.get(path),
    createNewTemporary: jest.fn((filename: string, graph: unknown) => {
      const created = {
        path: 'workflows/' + filename,
        isTemporary: true,
        content: JSON.stringify(graph),
      };
      known.set(created.path, created);
      return created;
    }),
    openWorkflowsInBackground: jest.fn(),
  };
  const documents = new ComfyDesktopDocuments({
    app: { extensionManager: { workflow: store } },
    sessions: {} as never,
    adapter: {} as never,
  });
  const entries = [
    entry('a', 'kept', kept.path),
    entry('b', 'Unsaved', null),
    entry('c', 'saved', saved.path),
    entry('d', 'gone', 'workflows/deleted.json'),
  ];
  expect(documents.reopen(entries, new Set())).toBe(false);
  expect(documents.reopen(entries, new Set(['b', 'c', 'd']))).toBe(true);
  // The unsaved tab, and the saved one whose file is gone, reopen from the checkpoint's document.
  expect(store.createNewTemporary.mock.calls.map(([name]) => name)).toEqual([
    'Unsaved.json',
    'gone.json',
  ]);
  expect(store.openWorkflowsInBackground).toHaveBeenCalledWith({
    left: [
      'workflows/kept.json',
      'workflows/Unsaved.json',
      'workflows/saved.json',
      'workflows/gone.json',
    ],
  });
});

test('the checkpoint decides the tab order, whichever tabs Comfy restored itself', () => {
  const tab = (path: string, filename: string, isTemporary = false) => ({
    path,
    filename,
    isTemporary,
  });
  const kept = tab('workflows/kept.json', 'kept');
  const unsaved = {
    ...tab('workflows/Unsaved.json', 'Unsaved', true),
    content: entry('b', 'Unsaved', null).document.graphJson,
  };
  const saved = tab('workflows/saved.json', 'saved');
  const other = tab('workflows/other.json', 'other');
  const store = {
    openWorkflows: [saved, other, unsaved, kept],
    reorderWorkflows(from: number, to: number) {
      const [moved] = this.openWorkflows.splice(from, 1);
      if (moved) this.openWorkflows.splice(to, 0, moved);
    },
  };
  const documents = new ComfyDesktopDocuments({
    app: { extensionManager: { workflow: store } },
    sessions: {} as never,
    adapter: {} as never,
  });
  documents.arrange([
    entry('a', 'kept', kept.path),
    entry('b', 'Unsaved', null),
    entry('c', 'saved', saved.path),
    entry('d', 'gone', 'workflows/gone.json'),
  ]);
  // A tab no entry names keeps its place after the checkpoint's tabs.
  expect(store.openWorkflows).toEqual([kept, unsaved, saved, other]);
});

test('the shown tab is opened as Comfy opens a tab: its document read first, then loaded', async () => {
  const calls: string[] = [];
  const state = { nodes: [], extra: { name: 'saved' } };
  const saved = {
    path: 'workflows/saved.json',
    filename: 'saved',
    isTemporary: false,
    isLoaded: false,
    changeTracker: null as { activeState: object } | null,
    async load() {
      calls.push('load');
      this.isLoaded = true;
      this.changeTracker = { activeState: state };
      return this;
    },
  };
  const shown = { path: 'workflows/shown.json', filename: 'shown', isTemporary: false };
  const store = { openWorkflows: [shown, saved], activeWorkflow: shown as object };
  const app = {
    extensionManager: { workflow: store },
    async loadGraphData(graph: object, clean: boolean, restore: boolean, workflow: object) {
      calls.push('loadGraphData');
      expect([graph, clean, restore, workflow]).toEqual([state, true, true, saved]);
      store.activeWorkflow = workflow;
    },
  };
  const documents = new ComfyDesktopDocuments({
    app,
    sessions: {} as never,
    adapter: {} as never,
  });
  const document = entry('c', 'saved', saved.path);
  expect(await documents.activate(document, () => true)).toBe(true);
  expect(calls).toEqual(['load', 'loadGraphData']);
  // The tab already shown is left alone.
  expect(await documents.activate(document, () => true)).toBe(false);
  expect(calls).toEqual(['load', 'loadGraphData']);
});

test('restores five distinct occurrences with duplicate labels and a missing saved file', () => {
  const saved = entry('saved', 'Kept', 'workflows/Kept.json');
  const missing = entry('missing', 'Deleted', 'workflows/Deleted.json');
  const first = entry('first', 'Duplicate', null);
  const second = entry('second', 'Duplicate', null);
  const third = entry('third', 'Duplicate', null);
  const stableGraph = (id: string): string =>
    JSON.stringify({
      nodes: [],
      extra: {
        sugarcubes_input_canvas: {
          version: 1,
          id: 'workflow-' + id,
          route: 'input',
          surface: null,
          mask: null,
        },
      },
    });
  const entries = [
    { ...first, document: { ...first.document, graphJson: stableGraph('first') } },
    saved,
    missing,
    { ...second, document: { ...second.document, graphJson: stableGraph('second') } },
    { ...third, document: { ...third.document, graphJson: stableGraph('third') } },
  ];
  const initial = [
    {
      filename: 'Duplicate',
      isTemporary: true,
      path: 'workflows/Duplicate (2).json',
      content: stableGraph('second'),
    },
    {
      filename: 'Kept',
      isTemporary: false,
      path: saved.document.path!,
      content: saved.document.graphJson,
    },
    {
      filename: 'Duplicate',
      isTemporary: true,
      path: 'workflows/Duplicate.json',
      content: stableGraph('first'),
    },
  ];
  const known = new Map(initial.map((item) => [item.path, item]));
  const store = {
    openWorkflows: [...initial],
    getWorkflowByPath: (path: string) => known.get(path),
    createNewTemporary(filename: string, graph: unknown) {
      const path = 'workflows/' + filename;
      const created = { filename, isTemporary: true, path, content: JSON.stringify(graph) };
      known.set(path, new Proxy(created, {}));
      return created;
    },
    openWorkflowsInBackground({ left }: { left: string[] }) {
      // Both native lookups expose the same canonical Pinia proxy.
      this.openWorkflows = left.flatMap((path) => {
        const item = known.get(path);
        return item ? [item] : [];
      });
    },
    reorderWorkflows(from: number, to: number) {
      const [moved] = this.openWorkflows.splice(from, 1);
      if (moved) this.openWorkflows.splice(to, 0, moved);
    },
  };
  const documents = new ComfyDesktopDocuments({
    app: { extensionManager: { workflow: store } },
    sessions: {
      read: () => ({
        open: store.openWorkflows.map((item) => ({
          sessionId: item.path,
          title: item.filename,
          path: item.path,
          generation: 0,
        })),
      }),
    } as never,
    adapter: {
      refresh: () => true,
      identifyHostWorkflow: (workflow: { path: string }) => workflow.path,
    } as never,
  });
  const existing = documents.match(entries, () => true);
  expect([...existing.keys()]).toEqual(['first', 'saved', 'second']);
  expect(documents.reopen(entries, new Set(['missing', 'third']))).toBe(true);
  const matched = documents.match(entries, () => true);
  expect([...matched.keys()]).toEqual(entries.map((item) => item.id));
  expect(new Set([...matched.values()].map((context) => context.sessionId)).size).toBe(5);
  documents.arrange(entries);
  expect(store.openWorkflows.map((item) => item.path)).toEqual(
    [...matched.values()].map((context) => context.path),
  );
});

test.each(['cancel', 'replace', 'switch', 'rename'])(
  'refuses desktop activation after a delayed read and %s',
  async (change) => {
    let current = true;
    const peer = { path: 'workflows/peer.json' };
    const tab = {
      path: 'workflows/saved.json',
      isTemporary: false,
      isLoaded: false,
      content: '{"nodes":[]}',
      async load() {
        if (change === 'cancel') current = false;
        if (change === 'replace') store.openWorkflows = [{ ...tab }];
        if (change === 'switch') store.activeWorkflow = peer;
        if (change === 'rename') tab.path = 'workflows/renamed.json';
      },
    };
    const store = { openWorkflows: [tab], activeWorkflow: null as unknown };
    const loadGraphData = jest.fn();
    const documents = new ComfyDesktopDocuments({
      app: { extensionManager: { workflow: store }, loadGraphData },
      sessions: {} as never,
      adapter: {} as never,
    });
    await expect(
      documents.activate(entry('saved', 'saved', tab.path), () => current),
    ).rejects.toThrow('superseded');
    expect(loadGraphData).not.toHaveBeenCalled();
  },
);

test('requires unique document evidence and retains the exact matched object', () => {
  const checkpoint = entry('id', 'Same', null);
  const first = {
    path: 'workflows/Same.json',
    filename: 'Same',
    isTemporary: true,
    isModified: true,
    content: '{"nodes":[1]}',
  };
  const store = { openWorkflows: [first] };
  const documents = new ComfyDesktopDocuments({
    app: { extensionManager: { workflow: store } },
    sessions: { read: () => ({ open: [{ sessionId: 'native' }] }) } as never,
    adapter: { refresh: () => true, identifyHostWorkflow: () => 'native' } as never,
  });
  const match = () => documents.match([checkpoint], () => true);
  expect(match().size).toBe(0);
  first.content = checkpoint.document.graphJson;
  store.openWorkflows.push({ ...first, path: 'workflows/peer.json' });
  expect(match().size).toBe(0);
  store.openWorkflows.pop();
  expect(match().size).toBe(1);
  store.openWorkflows = [{ ...first }];
  expect(match).toThrow('replaced');
});

test('a newer draft keeps its named graph even alongside a clone and a same-title peer', () => {
  const request = entry('id', 'Same', null);
  const checkpoint = {
    ...request,
    document: { ...request.document, graphJson: '{"id":"original","nodes":[]}' },
  };
  const draft = { filename: 'Same', isTemporary: true, content: '{"id":"original","nodes":[1]}' };
  const peer = { ...draft, content: '{"id":"peer","nodes":[]}' };
  const clone = { ...draft, filename: 'Clone' };
  const store = { openWorkflows: [peer, clone, draft] };
  const documents = new ComfyDesktopDocuments({
    app: { extensionManager: { workflow: store } },
    sessions: { read: () => ({ open: [{ sessionId: 'native' }] }) } as never,
    adapter: {
      refresh: () => true,
      identifyHostWorkflow: (workflow: unknown) => (workflow === draft ? 'native' : null),
    } as never,
  });
  expect(documents.match([checkpoint], () => true).size).toBe(1);
});
