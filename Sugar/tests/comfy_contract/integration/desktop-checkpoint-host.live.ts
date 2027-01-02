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

/** Observe SugarCubes desktop messages at the embedded-page boundary on a real Comfy installation. */
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Page } from '@playwright/test';
import type {
  SessionCheckpoint,
  SessionOperation,
} from '../../../integrations/contracts/SessionProtocol.generated.js';
import { expect, test } from '../support/LiveComfy.js';
import {
  command,
  importIntoBlank,
  loadWorkflow,
  setting,
  waitForWorkflowRestore,
} from '../support/NativeWorkflow.js';

import { connectDesktop as connect } from '../support/DesktopPeer.js';
async function observations(page: Page) {
  return page.evaluate(() => window.compatibilitySessionPeer.observations);
}
async function ready(page: Page) {
  return (await observations(page)).filter((row) => row.message.operation.kind === 'ready');
}
async function capture(page: Page, staleRetries = 0): Promise<SessionCheckpoint> {
  await expect
    .poll(async () => (await ready(page)).at(-1)?.message.operation)
    .toMatchObject({ kind: 'ready', committed: true, workflowPersistence: true });
  const id = await page.evaluate(() => window.compatibilitySessionPeer.requestCapture());
  const messages = async () =>
    (await observations(page))
      .map((row) => row.message)
      .filter((m) => m.requestId === id)
      .map((m) => m.operation);
  const terminal = async () =>
    (await messages()).find((op) => op.kind === 'error' || op.kind === 'commit');
  await expect
    .poll(terminal, { message: 'The desktop must answer a capture request' })
    .toBeDefined();
  const reply = await terminal();
  // As in the desktop, a sample that discovered a silent edit requires a new Ready fence.
  if (reply?.kind === 'error' && reply.failure.code === 'stale' && staleRetries > 0)
    return capture(page, staleRetries - 1);
  expect(
    reply,
    'The desktop capture must finish with a committed checkpoint transfer',
  ).toMatchObject({ kind: 'commit' });
  const chunks = (await messages())
    .filter((m): m is Extract<SessionOperation, { kind: 'chunk' }> => m.kind === 'chunk')
    .sort((a, b) => a.index - b.index);
  return JSON.parse(chunks.map((m) => m.text).join('')) as SessionCheckpoint;
}

test(
  'committed desktop readiness honors the native workflow persistence preference from startup',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await connect(page, false);
    await expect
      .poll(async () => (await ready(page)).at(-1)?.message.operation, {
        message:
          'P15: committed startup reports the installed disabled workflow persistence preference',
      })
      .toMatchObject({ kind: 'ready', committed: true, workflowPersistence: false });
    const states = await ready(page);
    await observeInstalledBehavior(
      info,
      states.map((s) => ({
        op:
          s.message.operation.kind === 'ready'
            ? {
                committed: s.message.operation.committed,
                persistence: s.message.operation.workflowPersistence,
              }
            : null,
        spinner: s.spinner,
        active: s.active,
      })),
      {
        committedDisabled: states.some(
          (s) =>
            s.message.operation.kind === 'ready' &&
            s.message.operation.committed &&
            !s.message.operation.workflowPersistence,
        ),
        committedEnabled: states.some(
          (s) =>
            s.message.operation.kind === 'ready' &&
            s.message.operation.committed &&
            s.message.operation.workflowPersistence,
        ),
      },
    );
    expect(
      states.some(
        (s) =>
          s.message.operation.kind === 'ready' &&
          s.message.operation.committed &&
          s.message.operation.workflowPersistence,
      ),
      'P15: a disabled session never announces a committed opt-in',
    ).toBe(false);
    await setting(page, 'Comfy.Workflow.Persist', true);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await waitForWorkflowRestore(page, 30_000);
    await expect
      .poll(async () => (await ready(page)).at(-1)?.message.operation, {
        message: 'P15: the next committed startup reports the new native persistence preference',
      })
      .toMatchObject({ committed: true, workflowPersistence: true });
  },
);

test(
  'the desktop checkpoint carries the actual installed frontend version and its unavailable fallback',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const directory = process.env.SUGAR_COMPAT_OUTPUT;
    if (!directory) throw new Error('Expected the host runner evidence directory.');
    const host = JSON.parse(await readFile(path.join(directory, 'versions.json'), 'utf8')) as {
      frontend: string;
    };
    await connect(page, true);
    await loadWorkflow(page);
    const current = await capture(page);
    await observeInstalledBehavior(
      info,
      { installed: host.frontend, reported: current.frontend },
      { matchesInstalledFrontend: current.frontend === host.frontend },
    );
    expect(
      current.frontend,
      'S182: the captured frontend version matches the installed frontend package',
    ).toBe(host.frontend);
    const old = await page.evaluateHandle(() =>
      Object.getOwnPropertyDescriptor(window, '__COMFYUI_FRONTEND_VERSION__'),
    );
    try {
      await page.evaluate(() => {
        Reflect.deleteProperty(window, '__COMFYUI_FRONTEND_VERSION__');
      });
      const fallback = await capture(page);
      expect(
        fallback.frontend,
        'S182: missing native frontend version is explicitly reported as Unavailable',
      ).toBe('Unavailable');
      expect(
        fallback.sugarcubes,
        'S182: the SugarCubes version survives loss of the frontend version',
      ).toBe(current.sugarcubes);
    } finally {
      await old.evaluate((descriptor) => {
        if (descriptor) Object.defineProperty(window, '__COMFYUI_FRONTEND_VERSION__', descriptor);
      });
      await old.dispose();
    }
  },
);

async function namedDesktopWorkflow(page: Page) {
  await setting(page, 'Comfy.Workflow.Persist', true);
  await loadWorkflow(page);
  await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as {
      graph: { serialize(): unknown };
      loadGraphData(data: unknown, clean: boolean, restore: boolean, name: string): Promise<void>;
    };
    await host.loadGraphData(host.graph.serialize(), true, true, 'Desktop Amber');
  });
  await expect
    .poll(
      () =>
        page.evaluate(() =>
          Object.keys(localStorage).some(
            (k) => k.includes('DraftIndex') && localStorage.getItem(k)?.includes('Desktop Amber'),
          ),
        ),
      {
        message:
          'The real native draft writer must save the named workflow before the next desktop startup',
      },
    )
    .toBe(true);
}

test(
  'desktop readiness waits for Comfy to finish loading the named native document before committing',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await namedDesktopWorkflow(page);
    await connect(page, true);
    await expect
      .poll(async () => (await ready(page)).at(-1)?.message.operation)
      .toMatchObject({ committed: true });
    const states = (await ready(page)).map(({ message, spinner, active, title }) => ({
      committed: message.operation.kind === 'ready' && message.operation.committed,
      spinner,
      active,
      title,
    }));
    await observeInstalledBehavior(info, states, {
      loadingBeforeCommit: states.some((s) => s.spinner === true && !s.committed),
      firstCommitted: states.find((s) => s.committed),
      prematureCommit: states.some((s) => s.spinner === true && s.committed),
    });
    expect(
      states.some((s) => s.spinner === true && !s.committed),
      'S181: the real Comfy startup reports its loading window before commitment',
    ).toBe(true);
    const first = states.find((s) => s.committed);
    expect(
      first,
      'S181: the first committed desktop message sees the native spinner settled, the restored named tab and its actual graph',
    ).toMatchObject({ spinner: false, active: 'Desktop Amber', title: 'Compatibility swatch' });
    expect(
      states.filter((s) => s.spinner === true && s.committed),
      'S181: no desktop commit can precede native loading completion',
    ).toEqual([]);
  },
);

async function materialize(page: Page, checkpoint: SessionCheckpoint) {
  const id = await page.evaluate(
    (value) => window.compatibilitySessionPeer.restore(value),
    checkpoint,
  );
  await expect
    .poll(
      async () =>
        (await observations(page))
          .filter((row) => row.message.requestId === id)
          .map((row) => row.message.operation)
          .find(
            (op) =>
              op.kind === 'error' || (op.kind === 'acknowledged' && op.phase === 'materialized'),
          ),
      { message: 'Comfy must acknowledge materialization of the transferred desktop checkpoint' },
    )
    .toMatchObject({ kind: 'acknowledged', phase: 'materialized' });
}

async function openNamedDocuments(page: Page, names: string[]) {
  await loadWorkflow(page);
  await page.evaluate(async (names) => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as {
      graph: { serialize(): { nodes: { id: number; title: string }[] } };
      loadGraphData(data: unknown, clean: boolean, restore: boolean, name: string): Promise<void>;
    };
    for (const name of names) {
      const graph = structuredClone(host.graph.serialize());
      const node = graph.nodes.find((node) => node.id === 1);
      if (!node) throw new Error('The native workflow must contain its identifying swatch');
      node.title = name + ' swatch';
      await host.loadGraphData(graph, true, true, name);
    }
  }, names);
}

async function nativeTabs(page: Page) {
  return page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    interface Doc {
      path: string;
      filename: string;
      isTemporary: boolean;
      lastModified: number;
    }
    const host = app as unknown as {
      extensionManager: { workflow: { openWorkflows: Doc[]; activeWorkflow: Doc } };
      graph: { getNodeById(id: number): { title: string } | null };
    };
    const { openWorkflows, activeWorkflow } = host.extensionManager.workflow;
    return {
      paths: openWorkflows.map((w) => w.path),
      active: activeWorkflow.path,
      title: host.graph.getNodeById(1)?.title,
      temporary: activeWorkflow.isTemporary,
      modified: activeWorkflow.lastModified,
    };
  });
}

test(
  'desktop checkpoint restores recorded tab order and preserves unrelated native tabs in order',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await connect(page, true);
    const names = ['Record Amber', 'Other Sage', 'Record Indigo', 'Other Coral'];
    await openNamedDocuments(page, names);
    const before = await nativeTabs(page);
    const checkpoint = await capture(page);
    const entries = ['Record Indigo', 'Record Amber'].map((name) => {
      const entry = checkpoint.entries.find((entry) => entry.document.name === name);
      if (!entry)
        throw new Error(
          'Missing named native checkpoint entry: ' +
            name +
            ' among ' +
            JSON.stringify(
              checkpoint.entries.map((e) => ({ name: e.document.name, path: e.document.path })),
            ),
        );
      return entry;
    });
    const recorded = entries.map(
      (e) =>
        before.paths.find(
          (path) =>
            path.endsWith('/' + e.document.name + '.json') || path === e.document.name + '.json',
        )!,
    );
    expect(
      recorded.every(Boolean),
      'Both recorded document names resolve to real native tab paths',
    ).toBe(true);
    const expected = [...recorded, ...before.paths.filter((path) => !recorded.includes(path))];
    expect(before.paths).not.toEqual(expected);
    const restore = { ...checkpoint, entries, activeEntry: entries[1].id };
    await reopenDesktop(page);
    expect(
      (await nativeTabs(page)).paths,
      'Native drafts restore the independent and recorded documents before checkpoint materialization',
    ).toEqual(before.paths);
    await materialize(page, restore);
    const actual = await nativeTabs(page);
    await observeInstalledBehavior(
      info,
      { before, recorded, expected, actual },
      {
        order: actual.paths.map((path) => expected.indexOf(path)),
        active: actual.active === recorded[1],
        title: actual.title,
      },
    );
    expect(
      actual.paths,
      'desktop-tab-order: recorded documents lead in checkpoint order and all unrelated native tabs retain their relative order',
    ).toEqual(expected);
    expect(
      [actual.active, actual.title],
      'desktop-tab-order: the recorded active native tab shows its own graph',
    ).toEqual([recorded[1], 'Record Amber swatch']);
  },
);

async function reopenDesktop(page: Page) {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await waitForWorkflowRestore(page, 30_000);
  await expect
    .poll(async () => (await ready(page)).at(-1)?.message.operation)
    .toMatchObject({ committed: true });
}
async function installSavedSwatch(page: Page) {
  await openNamedDocuments(page, ['Disk sibling', 'Native file swatch']);
  return page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    interface Saved {
      path: string;
      lastModified: number;
      isTemporary: boolean;
      load(): Promise<void>;
      activeState: unknown;
    }
    const host = app as unknown as {
      graph: { serialize(): unknown };
      extensionManager: {
        workflow: { syncWorkflows(): Promise<void>; getWorkflowByPath(path: string): Saved };
      };
      loadGraphData(
        graph: unknown,
        clean: boolean,
        restore: boolean,
        workflow: Saved,
      ): Promise<void>;
    };
    const path = 'workflows/Disk swatch ' + crypto.randomUUID() + '.json';
    const response = await fetch(
      '/api/userdata/' + encodeURIComponent(path) + '?overwrite=true&full_info=true',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(host.graph.serialize()),
      },
    );
    if (!response.ok) throw new Error('Saving the native workflow file failed: ' + response.status);
    const file = (await response.json()) as { modified: number };
    const store = host.extensionManager.workflow;
    await store.syncWorkflows();
    const saved = store.getWorkflowByPath(path);
    if (!saved || saved.isTemporary)
      throw new Error('The actual saved workflow must appear in the host file store');
    await saved.load();
    await host.loadGraphData(saved.activeState, true, true, saved);
    return { path, modified: file.modified };
  });
}
function replaceCheckpointTitle(
  checkpoint: SessionCheckpoint,
  entry: SessionCheckpoint['entries'][number],
  title: string,
  capturedAt: number,
) {
  const graph = JSON.parse(entry.document.graphJson) as { nodes: { id: number; title: string }[] };
  const swatch = graph.nodes.find((node) => node.id === 1);
  if (!swatch) throw new Error('Missing swatch in the native captured desktop graph');
  swatch.title = title;
  return {
    ...checkpoint,
    capturedAt,
    entries: checkpoint.entries.map((e) =>
      e !== entry
        ? e
        : {
            ...entry,
            document: { ...entry.document, graphJson: JSON.stringify(graph), dirty: true },
          },
    ),
  };
}
for (const authority of ['file', 'checkpoint'] as const) {
  test(
    authority + ' desktop restore keeps the native saved tab and shows the newer document',
    { tag: '@browser' },
    async ({ loaded: page }, info) => {
      await connect(page, true);
      const file = await installSavedSwatch(page);
      const checkpoint = await capture(page);
      const title = 'Desktop recovery swatch';
      // Isolate the saved-file comparison from native draft recovery, which has its own check.
      await page.evaluate(({ path, modified }) => {
        for (const key of Object.keys(localStorage).filter((key) =>
          key.startsWith('Comfy.Workflow.DraftIndex.v2:'),
        )) {
          const value = JSON.parse(localStorage.getItem(key)!) as {
            entries: Record<string, { path: string; updatedAt: number }>;
          };
          for (const item of Object.values(value.entries))
            if (item.path === path) item.updatedAt = modified - 2000;
          localStorage.setItem(key, JSON.stringify(value));
        }
      }, file);
      const saved = checkpoint.entries.find((e) => e.document.path === file.path);
      if (!saved) throw new Error('The native saved file was absent from the desktop checkpoint');
      const transfer = replaceCheckpointTitle(
        checkpoint,
        saved,
        title,
        authority === 'file' ? file.modified - 1 : Date.now() + 60000,
      );
      await reopenDesktop(page);
      const before = await nativeTabs(page);
      expect(
        before,
        'S180: the native store reopened the saved file with its disk timestamp and original graph',
      ).toMatchObject({
        active: file.path,
        temporary: false,
        modified: file.modified,
        title: 'Native file swatch swatch',
      });
      const identity = await page.evaluateHandle(async () => {
        const { app } = await import('/scripts/app.js');
        const store = (
          app as unknown as {
            extensionManager: { workflow: { activeWorkflow: object; openWorkflows: object[] } };
          }
        ).extensionManager.workflow;
        const subject = store.activeWorkflow,
          peers = store.openWorkflows.slice();
        return () => ({
          active: store.activeWorkflow === subject,
          peers: peers.every((p, i) => store.openWorkflows[i] === p),
        });
      });
      try {
        await materialize(page, transfer);
        const actual = await nativeTabs(page),
          same = await identity.evaluate((read) => read());
        await observeInstalledBehavior(
          info,
          {
            authority,
            file,
            capturedAt: transfer.capturedAt,
            before,
            actual,
            same,
          },
          {
            authority,
            same,
            active: actual.active === file.path,
            orderPreserved:
              actual.paths.every((path, i) => path === before.paths[i]) &&
              before.paths.length === actual.paths.length,
            title: actual.title,
          },
        );
        expect(
          same,
          'S180: materialization preserves native tab and sibling object identity',
        ).toEqual({ active: true, peers: true });
        expect(
          actual.paths,
          'S180: materialization preserves all native tab paths and their order',
        ).toEqual(before.paths);
        expect(
          [actual.active, actual.title],
          'S180: the active native saved workflow shows the newer ' + authority + ' document',
        ).toEqual([file.path, authority === 'file' ? 'Native file swatch swatch' : title]);
      } finally {
        await identity.dispose();
      }
    },
  );
}

for (const newest of ['native', 'desktop'] as const) {
  test(
    newest +
      ' desktop restoration compares the newest recoverable draft across two native workspaces',
    { tag: '@browser' },
    async ({ loaded: page }, info) => {
      await connect(page, true);
      await openNamedDocuments(page, ['Recoverable Amber']);
      const native = await nativeTabs(page);
      const checkpoint = await capture(page);
      const entry = checkpoint.entries.find((e) => e.document.name === 'Recoverable Amber');
      if (!entry) throw new Error('Expected the drafted native workflow in the desktop checkpoint');
      const historical = JSON.parse(
        await readFile('tests/comfy_contract/support/historical-workspace-draft.json', 'utf8'),
      ) as {
        frontend: string;
        storage: Record<
          string,
          {
            updatedAt: number;
            data?: string;
            entries?: Record<string, { path: string; updatedAt: number }>;
          }
        >;
      };
      const times = await page.evaluate(
        ({ path, graph, historical }) => {
          interface Index {
            entries: Record<
              string,
              { path: string; updatedAt: number; isTemporary: boolean; name: string }
            >;
          }
          interface DraftStore {
            saveDraft(
              path: string,
              graph: string,
              metadata: { name: string; isTemporary: boolean },
            ): boolean;
            getDraft(path: string): unknown;
          }
          const host = Reflect.get(window, 'app') as {
            extensionManager: { workflow: { _p: { _s: Map<string, DraftStore> } } };
          };
          const store = host.extensionManager.workflow._p._s.get('workflowDraftV2');
          if (!store) throw new Error('Native Comfy draft storage is unavailable');
          const workspace = 'Comfy.Workspace.Current',
            initial = sessionStorage.getItem(workspace);
          const write = (scope: string) => {
            if (scope === 'personal') sessionStorage.removeItem(workspace);
            else sessionStorage.setItem(workspace, JSON.stringify({ type: 'team', id: scope }));
            const indexes = () =>
              new Map(
                Object.keys(localStorage)
                  .filter((k) => k.includes('Workflow.DraftIndex.'))
                  .map((k) => [k, localStorage.getItem(k)] as const),
              );
            const old = indexes();
            if (
              !store.saveDraft(path, graph, {
                name: 'Recoverable Amber.json',
                isTemporary: true,
              }) ||
              !store.getDraft(path)
            )
              throw new Error('The native store failed to recover its ' + scope + ' draft');
            const changed = [...indexes()].filter(([k, value]) => value !== old.get(k));
            if (changed.length !== 1)
              throw new Error(
                'Expected one native workspace index write, observed ' +
                  JSON.stringify(changed.map(([key]) => key)),
              );
            const [key, value] = changed[0];
            const index = JSON.parse(value!) as Index;
            const draft = Object.values(index.entries).find((e) => e.path === path);
            if (!draft)
              throw new Error('Native draft index does not contain ' + path + ' in ' + key);
            return { key, at: draft.updatedAt };
          };
          return (async () => {
            try {
              const first = write('personal');
              const activeDrafts = Object.entries(localStorage).filter(([key]) =>
                key.startsWith('Comfy.Workflow.Draft'),
              );
              await new Promise<void>((resolve) => setTimeout(resolve, 30));
              const second = write('compatibility-peer');
              if (first.key !== second.key)
                return { first, second, source: 'two live native workspaces' };
              // The newer local frontend always writes the personal workspace; replay what the older installation left on disk.
              for (const [key, value] of activeDrafts) localStorage.setItem(key, value);
              let peerIndex = '';
              for (const [key, stored] of Object.entries(historical.storage)) {
                stored.updatedAt = second.at;
                if (stored.entries) {
                  const subject = Object.values(stored.entries).find((e) => e.path === path);
                  if (!subject)
                    throw new Error('Historical workspace contains a different document');
                  subject.updatedAt = second.at;
                  peerIndex = key;
                }
                localStorage.setItem(key, JSON.stringify(stored));
              }
              if (!peerIndex) throw new Error('Historical native workspace index was absent');
              return {
                first,
                second: { key: peerIndex, at: second.at },
                source: 'persisted workspace from frontend ' + historical.frontend,
              };
            } finally {
              if (initial === null) sessionStorage.removeItem(workspace);
              else sessionStorage.setItem(workspace, initial);
            }
          })();
        },
        { path: native.active, graph: entry.document.graphJson, historical },
      );
      expect(
        times.second.at - times.first.at,
        'P24: independently recoverable drafts have distinct native timestamps',
      ).toBeGreaterThan(1);
      expect(
        times.second.key,
        'P24: the native writer persisted independently recoverable workspace indexes',
      ).not.toBe(times.first.key);
      const capturedAt = newest === 'native' ? times.first.at + 1 : times.second.at + 1;
      const transfer = replaceCheckpointTitle(
        checkpoint,
        entry,
        'Recovered desktop swatch',
        capturedAt,
      );
      await reopenDesktop(page);
      const before = await nativeTabs(page);
      expect(before.active).toBe(native.active);
      const rewritten = await page.evaluate(
        ({ path, key }) => {
          const index = JSON.parse(localStorage.getItem(key)!) as {
            entries: Record<string, { path: string; updatedAt: number }>;
          };
          return Object.values(index.entries).find((e) => e.path === path)?.updatedAt;
        },
        { path: native.active, key: times.first.key },
      );
      expect(rewritten, 'Comfy rewrites the active native draft after boot').toBeGreaterThan(
        capturedAt,
      );
      await materialize(page, transfer);
      const actual = await nativeTabs(page);
      const expected = newest === 'native' ? native.title : 'Recovered desktop swatch';
      await observeInstalledBehavior(
        info,
        { times, capturedAt, rewritten, newest, expected, actual },
        {
          newest,
          active: actual.active === native.active,
          title: actual.title,
          expected,
          laterNativeDraft: times.second.at > times.first.at,
          rewrittenAfterCheckpoint: (rewritten ?? 0) > capturedAt,
        },
      );
      expect(
        [actual.active, actual.title],
        'P24: compare both pre-startup draft times before adopting the newer ' +
          newest +
          ' document',
      ).toEqual([native.active, expected]);
    },
  );
}

/** Count calls to the installed document owner without replacing graph serialization or history. */
async function watchCaptures(page: Page) {
  await page.evaluate(async () => {
    const path =
      '/extensions/SugarCubes/comfyui/ui/workflow/infrastructure/ComfyDesktopDocuments.js';
    const {
      ComfyDesktopDocuments,
    }: typeof import('../../../frontend/comfyui/ui/workflow/infrastructure/ComfyDesktopDocuments.js') =
      await import(path);
    const proto = ComfyDesktopDocuments.prototype;
    const capture = proto.capture;
    window.compatibilityCaptures = [];
    proto.capture = function (context, revision) {
      window.compatibilityCaptures.push(context.sessionId);
      return capture.call(this, context, revision);
    };
  });
}

for (const renderer of [false, true])
  test(
    (renderer ? 'Vue' : 'LiteGraph') +
      ' desktop editing a native field leaves other workflows out of graph delivery',
    { tag: '@browser' },
    async ({ loaded: page }, info) => {
      await connect(page, true);
      await setting(page, 'Comfy.VueNodes.Enabled', renderer);
      await openNamedDocuments(page, ['Untouched', 'Editing']);
      const original = await capture(page, 2);
      const active = original.entries.find((entry) => entry.id === original.activeEntry);
      if (!active || original.entries.length < 2)
        throw new Error('Expected multiple committed native tabs');
      await watchCaptures(page);
      const counts = await page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const host = app as unknown as {
          graph: {
            beforeChange(): void;
            afterChange(): void;
            getNodeById(id: number): { widgets: { value: number }[] };
          };
        };
        const graph = host.graph;
        const field = graph.getNodeById(1).widgets[0];
        for (const width of [48, 64, 80]) {
          graph.beforeChange();
          field.value = width;
          graph.afterChange();
          await Promise.resolve();
        }
        return window.compatibilityCaptures.length;
      });
      expect(counts, 'A graph commit must leave document capture to the checkpoint').toBe(0);
      const next = await capture(page, 2);
      const changed = next.entries.find((entry) => entry.id === active.id);
      const saved = JSON.parse(changed?.document.graphJson ?? '{}') as {
        nodes: { id: number; widgets_values: number[] }[];
      };
      const width = saved.nodes.find((n) => n.id === 1)?.widgets_values[0];
      const peers = original.entries
        .filter((e) => e.id !== active.id)
        .every((e) =>
          next.entries.some(
            (n) =>
              n.id === e.id &&
              n.document.graphRevision === e.document.graphRevision &&
              n.document.graphJson === e.document.graphJson,
          ),
        );
      const calls = await page.evaluate(() => window.compatibilityCaptures.splice(0));
      await observeInstalledBehavior(
        info,
        { counts, calls, peers, width },
        { counts, peers, width },
      );
      expect(width).toBe(80);
      expect(peers).toBe(true);
      expect(changed?.document.graphRevision).toBeGreaterThan(active.document.graphRevision);
      expect(calls).toHaveLength(1);
      await page.evaluate(() => {
        const field = document.createElement('input');
        document.body.append(field);
        for (const name of ['pointerup', 'keyup', 'input', 'change'])
          field.dispatchEvent(new Event(name, { bubbles: true }));
        field.remove();
      });
      await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 400)));
      expect(await page.evaluate(() => window.compatibilityCaptures)).toEqual([]);
    },
  );

test(
  'desktop prompt typing preserves the last character without graph captures per key',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await connect(page, true);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as Scene');
    await command(page, 'SugarCubes.ToggleMasonry');
    const editor = page.locator('.sugarcubes-workflow-masonry .cm-content');
    await expect(editor).toHaveText('sunlit garden');
    await editor.locator('.cm-line').click();
    await editor.press('End');
    await capture(page, 2);
    await watchCaptures(page);
    await page.keyboard.type('blue');
    await expect(editor).toHaveText('sunlit gardenblue');
    const count = await page.evaluate(() => window.compatibilityCaptures.length);
    const run = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as {
        graphToPrompt(): Promise<{ workflow: unknown; output: unknown }>;
      };
      const payload = await host.graphToPrompt();
      return JSON.stringify(payload.workflow).includes('sunlit gardenblue');
    });
    expect(run, 'Run sees the last character before the fallback timer').toBe(true);
    const checkpoint = await capture(page, 2);
    const retained = checkpoint.entries
      .find((entry) => entry.id === checkpoint.activeEntry)
      ?.document.graphJson.includes('sunlit gardenblue');
    await observeInstalledBehavior(
      info,
      { count, retained, run },
      { retained, run, perKey: count >= 4 },
    );
    expect(count).toBeLessThanOrEqual(1);
    expect(retained).toBe(true);
  },
);

test(
  'desktop history and immediate switch recover the final edit after a page replacement',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await connect(page, true);
    await openNamedDocuments(page, ['Peer', 'History']);
    const baseline = await capture(page, 2);
    const edited = baseline.entries.find((entry) => entry.id === baseline.activeEntry);
    if (!edited) throw new Error('Missing desktop document before native history');
    const history = await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as {
        graph: {
          getNodeById(id: number): { title: string };
          beforeChange(): void;
          afterChange(): void;
        };
        extensionManager: {
          workflow: {
            activeWorkflow: {
              changeTracker: { checkState(): void; undo(): Promise<void>; redo(): Promise<void> };
            };
          };
        };
      };
      const tracker = host.extensionManager.workflow.activeWorkflow.changeTracker;
      const node = () => host.graph.getNodeById(1);
      tracker.checkState();
      const before = node().title;
      host.graph.beforeChange();
      node().title = 'Final edit!';
      host.graph.afterChange();
      tracker.checkState();
      await tracker.undo();
      const undone = node().title;
      await tracker.redo();
      return { before, undone, redone: node().title };
    });
    expect(history.undone).toBe(history.before);
    expect(history.redone).toBe('Final edit!');
    await command(page, 'Workspace.PreviousOpenedWorkflow');
    const checkpoint = await capture(page, 2);
    const entry = checkpoint.entries.find((candidate) => candidate.id === edited.id);
    expect(checkpoint.activeEntry).not.toBe(edited.id);
    expect(entry?.document.graphJson).toContain('Final edit!');
    expect(entry?.document.graphRevision).toBeGreaterThan(edited.document.graphRevision);
    await reopenDesktop(page);
    await materialize(page, { ...checkpoint, activeEntry: edited.id });
    const restored = await nativeTabs(page);
    await observeInstalledBehavior(info, { history, restored }, { history, title: restored.title });
    expect(restored.title).toBe('Final edit!');
  },
);

test(
  'desktop opt out keeps native edits out of recovery capture',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await connect(page, false);
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as Scene');
    await command(page, 'SugarCubes.ToggleMasonry');
    const editor = page.locator('.sugarcubes-workflow-masonry .cm-content');
    await expect(editor).toHaveText('sunlit garden');
    await editor.locator('.cm-line').click();
    await editor.press('End');
    await expect
      .poll(async () => (await ready(page)).at(-1)?.message.operation)
      .toMatchObject({ committed: true, workflowPersistence: false });
    await watchCaptures(page);
    await page.keyboard.type('green');
    await expect(editor).toHaveText('sunlit gardengreen');
    await page.evaluate(() => new Promise<void>((resolve) => setTimeout(resolve, 400)));
    const captures = await page.evaluate(() => window.compatibilityCaptures);
    await observeInstalledBehavior(info, { captures }, { count: captures.length });
    expect(captures).toEqual([]);
  },
);

/** Measure editing side effects separately from the local presentation preference. */
async function promptDocumentState(page: Page) {
  return page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const host = app as unknown as {
      extensionManager: {
        workflow: {
          activeWorkflow: {
            path: string;
            isModified: boolean;
            changeTracker: { undoQueue: unknown[]; redoQueue: unknown[]; activeState: unknown };
          };
        };
      };
    };
    const workflow = host.extensionManager.workflow.activeWorkflow;
    const tracker = workflow.changeTracker;
    return {
      path: workflow.path,
      dirty: workflow.isModified,
      undo: tracker.undoQueue.length,
      redo: tracker.redoQueue.length,
      document: JSON.stringify(tracker.activeState),
    };
  });
}

/** Two files share their entire graph, so only workflow identity can separate their heights. */
async function promptFile(page: Page, path: string, action: 'save' | 'open' | 'close') {
  await page.evaluate(
    async ({ path, action }) => {
      const { app } = await import('/scripts/app.js');
      const { api } = await import('/scripts/api.js');
      const host = app as unknown as {
        graph: { serialize(): unknown };
        extensionManager: {
          workflow: {
            syncWorkflows(): Promise<void>;
            getWorkflowByPath(path: string): { load(): Promise<void>; activeState: unknown };
            closeWorkflow(workflow: object): Promise<unknown>;
          };
        };
      };
      const store = host.extensionManager.workflow;
      if (action === 'save') {
        const files = api as unknown as {
          storeUserData(path: string, data: string, options: object): Promise<unknown>;
        };
        await files.storeUserData(path, JSON.stringify(host.graph.serialize()), {
          overwrite: true,
          stringify: false,
        });
        await store.syncWorkflows();
        return;
      }
      const workflow = store.getWorkflowByPath(path);
      if (action === 'open') {
        await workflow.load();
        const loader = app as unknown as {
          loadGraphData(
            data: unknown,
            clean: boolean,
            restore: boolean,
            document: object,
          ): Promise<void>;
        };
        await loader.loadGraphData(workflow.activeState, true, true, workflow);
      } else await store.closeWorkflow(workflow);
    },
    { path, action },
  );
  await expect
    .poll(async () => (await promptDocumentState(page)).path === path)
    .toBe(action === 'open');
}

test(
  'desktop prompt heights follow restored drafts and reopened files without editing the workflow',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await setting(page, 'Comfy.VueNodes.Enabled', true);
    await setting(page, 'SugarCubes.Appearance.VisualStyle', 'fluent');
    await connect(page, true);
    await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as Scene');
    await command(page, 'SugarCubes.ToggleMasonry');
    const card = page
      .locator('.sugarcubes-workflow-masonry [data-masonry-card]')
      .filter({ has: page.locator('.cm-content') })
      .first();
    const grip = card.getByRole('separator', { name: /Resize/i });
    const height = () =>
      card.locator('.sc-cube-prompt-editor').evaluate((el) => el.getBoundingClientRect().height);
    await expect(grip).toBeVisible();
    const original = await height();
    await grip.press('ArrowDown');
    const manual = original + 16;
    await expect.poll(height).toBe(manual);
    const checkpoint = await capture(page, 2);
    await reopenDesktop(page);
    await materialize(page, checkpoint);
    await expect.poll(height).toBe(manual);
    const restored = await height();
    // Projected prompts intentionally have no roll button. Roll their enclosing Cube.
    await command(page, 'SugarCubes.ToggleMasonry');
    await expect(grip).toBeHidden();
    const collapse = page.locator('.lg-node').getByTestId('node-collapse-button').first();
    await expect(collapse).toHaveAttribute('aria-expanded', 'true');
    await collapse.evaluate((button) => (button as HTMLElement).click());
    await expect(collapse).toHaveAttribute('aria-expanded', 'false');
    await collapse.evaluate((button) => (button as HTMLElement).click());
    await expect(collapse).toHaveAttribute('aria-expanded', 'true');
    await command(page, 'SugarCubes.ToggleMasonry');
    await expect.poll(height).toBe(manual);
    const afterCollapse = await height();
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    const a = 'workflows/Height A ' + crypto.randomUUID() + '.json';
    const b = 'workflows/Height B ' + crypto.randomUUID() + '.json';
    await promptFile(page, a, 'save');
    await promptFile(page, b, 'save');
    await promptFile(page, a, 'open');
    await expect.poll(height).toBe(original);
    const before = await promptDocumentState(page);
    const stored = () => page.evaluate(() => localStorage.getItem('SugarCubes.PromptHeights.v1'));
    const initialPreferences = await stored();
    const box = (await grip.boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x, y + 32, { steps: 4 });
    await expect.poll(height).toBe(original + 32);
    expect(await stored()).toEqual(initialPreferences);
    await page.mouse.up();
    await expect.poll(stored).not.toEqual(initialPreferences);
    const after = await promptDocumentState(page);
    expect(after).toEqual(before);
    await promptFile(page, b, 'open');
    await expect.poll(height).toBe(original);
    const sibling = await height();
    const tab = (path: string) =>
      page
        .locator('[data-sc-workflow-tab]')
        .getByText(path.slice('workflows/'.length, -5), { exact: true });
    await tab(a).click();
    await expect.poll(async () => (await promptDocumentState(page)).path).toBe(a);
    await expect.poll(height).toBe(original + 32);
    const switched = await height();
    await tab(b).click();
    await expect.poll(async () => (await promptDocumentState(page)).path).toBe(b);
    await promptFile(page, a, 'close');
    await promptFile(page, a, 'open');
    await expect.poll(height).toBe(original + 32);
    const reopened = await height();
    await grip.press('Home');
    await tab(b).click();
    await expect.poll(async () => (await promptDocumentState(page)).path).toBe(b);
    await promptFile(page, a, 'close');
    await promptFile(page, a, 'open');
    await expect.poll(height).toBe(original);
    const reset = await height();
    await observeInstalledBehavior(
      info,
      { original, restored, afterCollapse, sibling, switched, reopened, reset },
      {
        unchanged:
          after.document === before.document &&
          after.undo === before.undo &&
          after.dirty === before.dirty,
        isolated: sibling === original,
        retained: reopened === switched && restored === afterCollapse,
        automatic: reset === original,
      },
    );
  },
);
