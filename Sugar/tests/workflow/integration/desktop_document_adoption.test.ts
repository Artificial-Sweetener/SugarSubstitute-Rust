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
/** Prove a restored tab shows the newer of the checkpoint's document and the one Comfy reopened. */
import { expect, test } from '@jest/globals';
import { desktopRuntimeFixture } from '../support/desktop_runtime.js';
import { DesktopSessionCancellation } from '../../../frontend/comfyui/ui/workflow/domain/DesktopSession.js';

test.each([false, true])(
  'a Python import retires only a pristine startup tab (edited=%s)',
  async (edited) => {
    const f = await desktopRuntimeFixture();
    const example = f.checkpoint.entries[0];
    if (!example) throw new Error('Missing fixture entry');
    const [starter] = await f.host.reopen(
      [
        {
          ...example.document,
          name: 'Unsaved Workflow',
          temporary: true,
          path: null,
          graphJson: JSON.stringify({ nodes: [], groups: [], links: [] }),
          baselineGraphJson: null,
        },
      ],
      0,
    );
    if (!starter) throw new Error('Missing startup tab');
    starter.isModified = edited;
    f.host.committed();
    const saved = { ...f.checkpoint, producer: 'SugarSubstitute/Python 0.28.0' };
    for (const { document } of saved.entries) {
      if (document.path) f.host.save(document.path, JSON.parse(document.graphJson) as object);
    }
    const restored = await f.runtime.materialize(saved, new DesktopSessionCancellation());
    expect(restored).toHaveLength(saved.entries.length);
    expect(f.host.workflow.openWorkflows.includes(starter)).toBe(edited);
    expect(f.host.workflow.openWorkflows.length).toBe(saved.entries.length + Number(edited));
    f.dispose();
  },
);

const older = { nodes: [{ id: 7, type: 'SaveImage', title: 'Before the last edits' }], extra: {} };

/** Reopen every checkpoint tab as Comfy does after a page that died: with an older document. */
async function reopenedOlder(activeIndex = 0) {
  const f = await desktopRuntimeFixture();
  const tabs = await f.host.reopen(
    f.checkpoint.entries.map((entry) => ({
      ...entry.document,
      graphJson: JSON.stringify(older),
      baselineGraphJson: null,
    })),
    activeIndex,
  );
  f.host.committed();
  const saved = f.checkpoint.entries.map((entry) => JSON.parse(entry.document.graphJson) as object);
  const restore = () => f.runtime.materialize(f.checkpoint, new DesktopSessionCancellation());
  return { f, tabs, saved, restore };
}

test('a tab Comfy reopened with an older document takes the document its checkpoint saved', async () => {
  const { f, tabs, saved, restore } = await reopenedOlder();
  const bindings = await restore();
  // The shown tab is loaded with the saved graph; the background tab holds it for its activation.
  expect(f.host.app.rootGraph.serialize()).toEqual(saved[0]);
  expect(tabs[0]?.changeTracker?.activeState).toEqual(saved[0]);
  expect(f.host.workflow.openWorkflows[1]?.changeTracker?.activeState).toEqual(saved[1]);
  expect(tabs[1]?.changeTracker?.activeState ?? JSON.parse(tabs[1]?.content ?? '{}')).toEqual(
    older,
  );
  expect(f.host.workflow.openWorkflows.slice(0, 2).map((tab) => tab.isModified)).toEqual(
    f.checkpoint.entries.map((entry) => entry.document.dirty),
  );
  // An unrelated temporary with the checkpoint title stays open after the restored tabs.
  expect(f.host.workflow.openWorkflows).toEqual([
    tabs[0],
    expect.objectContaining({ filename: 'Unsaved duplicate (2)' }),
    tabs[1],
  ]);
  expect(f.host.workflow.activeWorkflow).toBe(tabs[0]);
  // The restore is not an edit: every tab keeps the revision its checkpoint recorded.
  expect(bindings.map((binding) => binding.graphRevision)).toEqual(
    f.checkpoint.entries.map((entry) => entry.document.graphRevision),
  );
  expect(f.errors).toEqual([]);
  f.dispose();
});

test('a draft Comfy kept after the checkpoint was captured stays, and so does a file saved after it', async () => {
  const { f, tabs, restore } = await reopenedOlder();
  const [savedTab, temporaryTab] = tabs;
  if (!savedTab || !temporaryTab) throw new Error('The fixture needs a saved and a temporary tab.');
  f.setDraftTimes((path) => (path === temporaryTab.path ? f.checkpoint.capturedAt + 1 : null));
  savedTab.lastModified = f.checkpoint.capturedAt + 1;
  await restore();
  expect(f.host.app.rootGraph.serialize()).toEqual(older);
  expect(
    temporaryTab.changeTracker?.activeState ?? JSON.parse(temporaryTab.content ?? '{}'),
  ).toEqual(older);
  expect(f.errors).toEqual([]);
  f.dispose();
});

test.each(['later draft', 'unreadable drafts'] as const)(
  'a tab that keeps what Comfy reopened still knows what it was saved as (%s)',
  async (why) => {
    const { f, tabs } = await reopenedOlder();
    f.setDraftTimes(() => (why === 'later draft' ? f.checkpoint.capturedAt + 1 : 'unreadable'));
    const saved = { nodes: [], extra: { title: 'As saved' } };
    // Comfy builds a tab without a file from its draft alone, and finds nothing changed in it.
    for (const tab of tabs) tab.isModified = false;
    const entries = f.checkpoint.entries.map((entry, index) => ({
      ...entry,
      document: {
        ...entry.document,
        dirty: index === 0,
        baselineGraphJson: JSON.stringify(saved),
      },
    }));
    await f.runtime.materialize({ ...f.checkpoint, entries }, new DesktopSessionCancellation());
    expect(f.host.app.rootGraph.serialize()).toEqual(older);
    expect(tabs[0]?.changeTracker?.initialState).toEqual(saved);
    expect(tabs[0]?.isModified).toBe(true);
    expect(f.errors).toEqual([]);
    f.dispose();
  },
);

test('a tab with no unsaved edits stays without them, and one edited after its checkpoint has them', async () => {
  for (const edited of [false, true]) {
    const f = await desktopRuntimeFixture();
    const entries = f.checkpoint.entries.map((entry) => ({
      ...entry,
      document: { ...entry.document, dirty: false, baselineGraphJson: entry.document.graphJson },
    }));
    const [tab] = await f.host.reopen(
      entries.map((entry) => ({
        ...entry.document,
        graphJson: edited ? JSON.stringify(older) : entry.document.graphJson,
      })),
      0,
    );
    f.host.committed();
    f.setDraftTimes(() => f.checkpoint.capturedAt + 1);
    await f.runtime.materialize({ ...f.checkpoint, entries }, new DesktopSessionCancellation());
    expect(tab?.isModified).toBe(edited);
    expect(f.errors).toEqual([]);
    f.dispose();
  }
});

test('a freshly copied Python project reopens with its unsaved edits and original baseline', async () => {
  const { f, tabs, saved } = await reopenedOlder(1);
  const [named] = tabs;
  if (!named) throw new Error('Expected the saved workflow.');
  named.lastModified = f.checkpoint.capturedAt + 100;
  const checkpoint = {
    ...f.checkpoint,
    producer: 'SugarSubstitute/Python 0.28.0',
    entries: f.checkpoint.entries.map((entry) => ({
      ...entry,
      document: { ...entry.document, dirty: true, baselineGraphJson: JSON.stringify(older) },
    })),
  };
  await f.runtime.materialize(checkpoint, new DesktopSessionCancellation());
  const doc = checkpoint.entries[0]!.document;
  expect(named.changeTracker?.activeState).toEqual(saved[0]);
  expect(named.changeTracker?.initialState).toEqual(
    JSON.parse(doc.baselineGraphJson ?? doc.graphJson),
  );
  expect(named.isModified).toBe(doc.dirty);
  expect(f.host.workflow.openWorkflows).toEqual([
    tabs[0],
    expect.objectContaining({ filename: 'Unsaved duplicate (2)' }),
    tabs[1],
  ]);
  expect(f.host.workflow.activeWorkflow).toBe(named);
  expect(f.errors).toEqual([]);
  f.dispose();
});

test('a draft older than the checkpoint does not keep its tab, whichever tab Comfy showed', async () => {
  const { f, tabs, saved, restore } = await reopenedOlder(1);
  f.setDraftTimes(() => f.checkpoint.capturedAt - 1);
  await restore();
  // The tab the checkpoint showed is shown again, each tab holding its saved graph.
  const shown = f.checkpoint.entries.findIndex((entry) => entry.id === f.checkpoint.activeEntry);
  expect(shown).toBe(0);
  expect(f.host.app.rootGraph.serialize()).toEqual(saved[0]);
  expect(tabs[0]?.changeTracker?.activeState).toEqual(saved[0]);
  expect(f.host.workflow.openWorkflows[1]?.changeTracker?.activeState).toEqual(saved[1]);
  expect(tabs[1]?.changeTracker?.activeState ?? JSON.parse(tabs[1]?.content ?? '{}')).toEqual(
    older,
  );
  expect(f.host.workflow.activeWorkflow).toBe(tabs[0]);
  expect(f.errors).toEqual([]);
  f.dispose();
});

test('when Comfy’s draft times cannot be read, every tab keeps what Comfy reopened', async () => {
  const { f, tabs, restore } = await reopenedOlder();
  f.setDraftTimes(() => 'unreadable');
  await restore();
  expect(f.host.app.rootGraph.serialize()).toEqual(older);
  expect(f.host.workflow.openWorkflows).toEqual([
    tabs[0],
    expect.objectContaining({ filename: 'Unsaved duplicate (2)' }),
    tabs[1],
  ]);
  expect(f.errors).toEqual([]);
  f.dispose();
});

test('a tab that already shows what its checkpoint saved is not loaded again', async () => {
  const f = await desktopRuntimeFixture();
  await f.host.reopen(
    f.checkpoint.entries.map((entry) => entry.document),
    0,
  );
  f.host.committed();
  let loads = 0;
  const load = f.host.app.loadGraphData.bind(f.host.app);
  f.host.app.loadGraphData = async (...args: Parameters<typeof load>) => {
    loads += 1;
    await load(...args);
  };
  await f.runtime.materialize(f.checkpoint, new DesktopSessionCancellation());
  expect(loads).toBe(0);
  expect(f.errors).toEqual([]);
  f.dispose();
});
