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
/** Prove catalog and byte delivery compose without restarting same-run previews or retaining hidden pixels. */

import { CanvasViewRegistry } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasViewRegistry.js';
import { CanvasSelectionController } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasSelectionController.js';
import { CanvasImageBudget } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasImageBudget.js';
import { CanvasImageAllowances } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasImageAllowances.js';
import { CanvasImageDecodeScheduler } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasImageDecodeScheduler.js';
import { CanvasImageResources } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasImageResources.js';
import { canvasDisplayPlan } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasDisplayPlan.js';
import { BrowserCanvasResources } from '../../../frontend/comfyui/ui/output_canvas/infrastructure/BrowserCanvasResources.js';
import { BrowserCanvasOverview } from '../../../frontend/comfyui/ui/output_canvas/presentation/browser/BrowserCanvasOverview.js';
import { CanvasFrameFixture } from '../support/CanvasFrameFixture.js';
import type { BrowserCanvasImagePayload } from '../../../frontend/comfyui/ui/output_canvas/infrastructure/BrowserCanvasImageLoader.js';
import type {
  CanvasDecodedImage,
  CanvasImageInput,
  CanvasImageLoadPort,
} from '../../../frontend/comfyui/ui/output_canvas/domain/CanvasImageResource.js';
import type { ImageDimensions } from '../../../frontend/comfyui/ui/execution/domain/WorkflowOutput.js';
import type { WorkflowPreview } from '../../../frontend/comfyui/ui/execution/domain/WorkflowPreview.js';
import type { CanvasCatalogSnapshot } from '../../../frontend/comfyui/ui/output_canvas/domain/CanvasCatalog.js';
import { canvasCatalogFixture } from '../support/CanvasCatalogFixture.js';
import { settleCanvasImages } from '../support/CanvasImageFixture.js';
import { WorkflowTestClock } from '../../execution/support/workflow_results.js';

interface PlatformLoad {
  readonly input: CanvasImageInput<BrowserCanvasImagePayload>;
  readonly resolve: (image: CanvasDecodedImage<HTMLImageElement>) => void;
  readonly reject: (error: Error) => void;
  released: boolean;
}

/** Control only platform decoding while using the actual navigation, resource, and allowance owners. */
function fixture() {
  const catalog = canvasCatalogFixture();
  const views = new CanvasViewRegistry(() => 'browser-resources');
  const view = views.create(catalog.sessionId).viewId;
  const selection = new CanvasSelectionController(views, { latestOrder: () => 0 });
  selection.reconcile(view, catalog);
  selection.apply(view, catalog, {
    type: 'select-source',
    selection: { sourceId: catalog.entries[0]!.source.id, batchIndex: 0 },
  });
  const clock = new WorkflowTestClock();
  const budget = new CanvasImageBudget();
  const allowances = new CanvasImageAllowances();
  const loads: PlatformLoad[] = [];
  const loader: CanvasImageLoadPort<BrowserCanvasImagePayload, HTMLImageElement> = {
    /** Supply a controllable decode lease, retaining diagnostics only in this test boundary. */
    start(input) {
      let resolve: PlatformLoad['resolve'] = () => {
        throw new Error('Decode is uninitialized.');
      };
      let reject: PlatformLoad['reject'] = () => {
        throw new Error('Decode is uninitialized.');
      };
      const completion = new Promise<CanvasDecodedImage<HTMLImageElement>>((ready, failed) => {
        resolve = ready;
        reject = failed;
      });
      const load = { input, resolve, reject, released: false };
      loads.push(load);
      return {
        completion,
        cancel: () => {
          load.released = true;
        },
      };
    },
  };
  const decodes = new CanvasImageDecodeScheduler(loader, clock);
  const errors: unknown[] = [];
  const resources = new CanvasImageResources({
    clock,
    budget,
    decodes,
    changed: () => {},
    logger: {
      error: (...args: unknown[]) => {
        errors.push(args);
      },
    },
  });
  /** The preview owner's bytes, by token, of a stopped run's newest image. */
  const owned = new Map<string, Blob>();
  const browser = new BrowserCanvasResources(
    resources,
    budget,
    allowances,
    (item) => `http://localhost/view?filename=${item.file.filename}&v=${item.id}`,
    (preview) => owned.get(preview.token) ?? null,
  );
  /** Project a current authoritative selection with optional transient metadata. */
  const plan = (current: CanvasCatalogSnapshot = catalog, preview: WorkflowPreview | null = null) =>
    canvasDisplayPlan(views.read(view), current, selection.items(view, current), preview);
  /** Complete one platform load with observable release authority. */
  const ready = async (
    index: number,
    dimensions: ImageDimensions = { width: 3840, height: 2160 },
  ) => {
    const load = loads[index]!;
    const handle = document.createElement('img');
    load.resolve({
      handle,
      dimensions,
      release: () => {
        load.released = true;
      },
    });
    await settleCanvasImages();
    browser.measured();
  };
  /** Correlate a newer execution's unknown-batch source-level frame. */
  const preview = (sequence: number): WorkflowPreview => ({
    sessionId: catalog.result.context.sessionId,
    generation: catalog.generation,
    promptId: 'prompt:preview',
    sourceId: catalog.entries[0]!.source.id,
    runOrder: 2,
    sequence,
    token: `preview:${sequence}`,
    dimensions: null,
  });
  return {
    catalog,
    views,
    view,
    selection,
    clock,
    budget,
    allowances,
    loads,
    resources,
    browser,
    plan,
    ready,
    preview,
    owned,
    errors,
  };
}

describe('browser resource composition', () => {
  test.each(['base final', 'base preview', 'pending base final'] as const)(
    'the upscale borrows the %s until its first pixels and stays visible through a failed final',
    async (prior) => {
      const f = fixture();
      f.views.update(f.view, (state) => ({ ...state, mode: 'overview' }));
      const grid = new BrowserCanvasOverview(
        document.createElement('div'),
        new CanvasFrameFixture(),
        (cells) => f.browser.overview(cells),
        () => {},
      );
      Object.defineProperties(grid.element, {
        clientWidth: { value: 800 },
        clientHeight: { value: 600 },
      });
      const unsubscribe = f.resources.subscribe(() => grid.images(f.resources.read()));
      const present = (stage: number, sequence?: number) => {
        const entry = f.catalog.entries[stage]!;
        const item = entry.items[0]!;
        const preview =
          sequence === undefined
            ? null
            : {
                ...f.preview(sequence),
                sourceId: entry.source.id,
                scene: { runId: 'group', key: 'morning', sourceOrder: entry.source.order },
              };
        const catalog: CanvasCatalogSnapshot = {
          ...f.catalog,
          sceneOverview: true,
          result: {
            ...f.catalog.result,
            runOrder: 2,
            runStatus: 'running',
            preview,
            scenes: { id: 'group', running: 'morning', scenes: [] },
          },
          entries: [
            {
              ...entry,
              scene: 'morning',
              preview,
              summary: { ...entry.summary, batchCount: 1 },
              items: preview ? [] : [{ ...item, provenance: { ...item.provenance, runOrder: 2 } }],
            },
          ],
        };
        f.browser.reconcile(f.plan(catalog, preview));
        grid.reconcile(catalog, true);
        return preview;
      };
      const bytes = new Blob(['frame']);
      const shown = () => grid.element.querySelector('img');
      try {
        const first = present(0, prior === 'base final' ? undefined : 1);
        if (first) f.browser.receive(first, bytes);
        await f.ready(0, { width: 64, height: 64 });
        const base = shown();
        expect(base).not.toBeNull();
        const button = grid.element.querySelector('button');
        if (prior === 'pending base final') present(0);
        const next = present(1, 2)!;
        expect(shown()).toBe(base);
        expect(grid.draggable(base)).toBeNull();
        expect(grid.contextTarget(button)).toBeNull();
        f.browser.receive(next, bytes);
        if (prior === 'pending base final') await f.ready(1, { width: 64, height: 64 });
        expect(shown()).toBe(base);
        expect(grid.element.textContent).toBe('');
        expect(f.loads[0]?.released).toBe(false);
        await f.ready(f.loads.length - 1, { width: 32, height: 32 });
        const live = shown();
        expect(live).not.toBeNull();
        expect(live).not.toBe(base);
        expect(f.loads[0]?.released).toBe(true);
        expect(f.resources.diagnostics()).toMatchObject({
          displayed: 1,
          pendingDecodes: 0,
          queuedInputs: 0,
          estimatedBytes: 32 * 32 * 4,
        });
        present(1);
        expect(shown()).toBe(live);
        f.loads.at(-1)!.reject(new Error('could not decode upscale'));
        await settleCanvasImages();
        expect(shown()).toBe(live);
        expect(grid.element.querySelector('button')).toBe(button);
        expect(grid.element.textContent).toContain('could not be loaded');
        expect(grid.contextTarget(button)).toBeNull();
        expect(f.errors).toHaveLength(1);
      } finally {
        unsubscribe();
        grid.dispose();
        f.browser.dispose();
      }
      expect(f.resources.diagnostics().estimatedBytes).toBe(0);
      expect(f.loads.every((load) => load.released || load === f.loads.at(-1))).toBe(true);
    },
  );

  test.each(['ready', 'error', 'budget'])(
    'All retains the preview until its own final is ready and exposes a %s outcome',
    async (outcome) => {
      const f = fixture();
      f.views.update(f.view, (state) => ({ ...state, mode: 'overview' }));
      const grid = new BrowserCanvasOverview(
        document.createElement('div'),
        new CanvasFrameFixture(),
        (cells) => f.browser.overview(cells),
        () => {},
      );
      Object.defineProperties(grid.element, {
        clientWidth: { value: 800 },
        clientHeight: { value: 600 },
      });
      const unsubscribe = f.resources.subscribe(() => grid.images(f.resources.read()));
      const entry = f.catalog.entries[0]!;
      const item = entry.items[0]!;
      const present = (preview: WorkflowPreview | null, id = 'first') => {
        const catalog: CanvasCatalogSnapshot = {
          ...f.catalog,
          sceneOverview: true,
          result: {
            ...f.catalog.result,
            runOrder: 2,
            runStatus: 'running',
            preview,
            scenes: { id, running: 'morning', scenes: [] },
          },
          entries: [
            {
              ...entry,
              scene: 'morning',
              preview,
              summary: { ...entry.summary, batchCount: 1 },
              items: preview ? [] : [{ ...item, provenance: { ...item.provenance, runOrder: 2 } }],
            },
          ],
        };
        const plan = f.plan(catalog, preview);
        f.browser.reconcile(plan);
        grid.reconcile(catalog, true);
        if (preview) f.browser.receive(preview, new Blob(['preview']));
      };
      const shown = () => grid.element.querySelector('img');
      try {
        present(f.preview(1));
        expect(grid.element.querySelector('button')).toBeNull();
        await f.ready(0);
        const first = shown();
        const button = grid.element.querySelector('button');
        expect(first).not.toBeNull();
        f.clock.advance(100);
        present(f.preview(2));
        expect(shown()).toBe(first);
        await f.ready(1);
        const last = shown();
        expect(last).not.toBe(first);
        expect(last).not.toBeNull();
        present(null);
        expect(shown()).toBe(last);
        expect(grid.draggable(last)).toBeNull();
        expect(grid.contextTarget(button)).toBeNull();
        expect(grid.element.textContent).toBe('');
        expect(f.loads[1]?.released).toBe(false);
        if (outcome !== 'ready') {
          if (outcome === 'error') {
            f.loads[2]!.reject(new Error('Final image failed to decode.'));
            await settleCanvasImages();
          } else await f.ready(2, { width: 8192, height: 8192 });
          expect(shown()).toBe(last);
          expect(grid.draggable(last)).toBeNull();
          expect(grid.contextTarget(button)).toBeNull();
          expect(grid.element.textContent).toContain(
            outcome === 'error' ? 'could not be loaded' : 'MiB',
          );
          expect(f.errors).toHaveLength(outcome === 'error' ? 1 : 0);
          return;
        }
        await f.ready(2);
        expect(shown()).not.toBe(last);
        expect(grid.element.querySelector('button')).toBe(button);
        const final = shown();
        expect(grid.draggable(final)?.key).toBe(item.id);
        expect(grid.contextTarget(button)).toMatchObject({ itemId: item.id });
        expect(f.loads[1]?.released).toBe(true);
        present(f.preview(3), 'new-run');
        expect(shown()).toBeNull();
        expect(grid.draggable(final)).toBeNull();
        expect(f.loads[2]?.released).toBe(true);
        expect(f.errors).toEqual([]);
      } finally {
        unsubscribe();
        grid.dispose();
        f.browser.dispose();
        expect(f.resources.diagnostics().estimatedBytes).toBe(0);
      }
    },
  );

  test.each(['final', 'next-run'])(
    'retires an overview preview at %s before deferred cell layout',
    async (transition) => {
      const f = fixture();
      const preview = f.preview(1);
      const entry = f.catalog.entries[0]!;
      const current: CanvasCatalogSnapshot = {
        ...f.catalog,
        result: { ...f.catalog.result, runOrder: 2, runStatus: 'running', preview },
        entries: [{ ...entry, items: [], preview }],
      };
      f.views.update(f.view, (state) => ({ ...state, mode: 'overview' }));
      f.browser.reconcile(f.plan(current, preview));
      f.browser.overview([
        {
          key: 'preview',
          selection: { sourceId: entry.source.id, batchIndex: 0 },
          label: 'Preview',
          item: null,
          preview: true,
        },
      ]);
      f.browser.receive(preview, new Blob(['preview']));
      await f.ready(0, { width: 512, height: 288 });
      if (transition === 'final')
        f.browser.reconcile(f.plan(canvasCatalogFixture(2, 0, [entry.source])));
      else {
        const next = { ...preview, promptId: 'prompt:next' as const, runOrder: 3, token: 'next' };
        const catalog: CanvasCatalogSnapshot = {
          ...current,
          result: { ...current.result, runOrder: 3, presentedRunOrder: 3, preview: next },
          entries: [{ ...entry, items: [], preview: next }],
        };
        f.browser.reconcile(f.plan(catalog, next));
      }
      expect(f.resources.read()).toEqual([]);
      expect(f.loads[0]?.released).toBe(true);
      f.browser.dispose();
    },
  );

  test.each([0, 2])(
    'moves a visible same-run preview from overview position %i without awaiting another frame',
    async (index) => {
      const f = fixture();
      const preview = f.preview(1);
      const entry = f.catalog.entries[0]!;
      const current: CanvasCatalogSnapshot = {
        ...f.catalog,
        result: { ...f.catalog.result, runOrder: 2, runStatus: 'running', preview },
        entries: [{ ...entry, items: [], preview }],
      };
      const cell = {
        key: 'preview-cell',
        selection: { sourceId: entry.source.id, batchIndex: 0 },
        label: 'Preview',
        item: null,
        preview: true,
      };
      f.views.update(f.view, (state) => ({
        ...state,
        mode: 'overview',
        selection: { sourceId: entry.source.id, batchIndex: index },
      }));
      f.browser.reconcile(f.plan(current, preview));
      f.browser.overview([cell]);
      f.browser.receive(preview, new Blob(['preview']));
      await f.ready(0, { width: 512, height: 288 });
      const frame = f.resources.read()[0]!.frame;
      expect(frame?.selection.batchIndex).toBe(0);
      f.views.update(f.view, (state) => ({ ...state, mode: 'image', selection: cell.selection }));
      f.browser.reconcile(f.plan(current, preview));
      expect(f.resources.read()[0]?.frame).toBe(frame);
      expect(f.resources.read()[0]?.slot).toBe('primary');
      expect(f.browser.previewStarted).toBe(true);
      f.views.update(f.view, (state) => ({ ...state, mode: 'overview' }));
      f.browser.reconcile(f.plan(current, preview));
      f.browser.overview([cell]);
      expect(f.resources.read()[0]?.frame).toBe(frame);
      expect(f.resources.read()[0]?.slot).toBe(cell.key);
      expect(f.loads).toHaveLength(1);
      const next = { ...preview, promptId: 'prompt:next' as const, runOrder: 3, token: 'new-run' };
      f.views.update(f.view, (state) => ({ ...state, mode: 'image' }));
      f.browser.reconcile(f.plan(current, next));
      expect(f.resources.read()).toEqual([]);
      expect(f.loads[0]?.released).toBe(true);
      f.browser.dispose();
    },
  );

  test('does not restart pending same-run previews for metadata/camera/wipe changes and finals bypass their cadence', async () => {
    const f = fixture();
    f.browser.reconcile(f.plan());
    await f.ready(0);
    const blob = new Blob(['preview']);
    f.browser.reconcile(f.plan(f.catalog, f.preview(1)));
    f.browser.receive(f.preview(1), blob);
    expect(f.loads).toHaveLength(2);
    for (let frame = 2; frame <= 100; frame++) {
      f.browser.reconcile(f.plan(f.catalog, f.preview(frame)));
      f.browser.receive(f.preview(frame), blob);
    }
    expect(f.loads).toHaveLength(2);
    expect(f.loads[1]?.released).toBe(false);
    expect(f.resources.diagnostics().queuedInputs).toBe(1);
    await f.ready(1);
    expect(f.resources.read()[0]?.frame?.preview).toBe(true);
    const final = canvasCatalogFixture(
      2,
      0,
      f.catalog.entries.slice(0, 1).map((entry) => entry.source),
    );
    f.selection.reconcile(f.view, final);
    f.browser.reconcile(f.plan(final));
    expect(f.loads).toHaveLength(3);
    expect(f.loads[2]?.input.preview).toBe(false);
    expect(f.loads[1]?.released).toBe(true);
    await f.ready(2);
    expect(f.resources.read()[0]?.frame?.key).toBe(final.entries[0]?.items[0]?.id);
    f.browser.dispose();
    expect(f.loads.every((load) => load.released)).toBe(true);
    expect(f.resources.diagnostics().estimatedBytes).toBe(0);
  });

  test("shows a stopped run's newest preview again from its owner when its tab is chosen", async () => {
    const f = fixture();
    const preview = f.preview(7);
    const blob = new Blob(['preview']);
    f.browser.reconcile(f.plan(f.catalog, preview));
    f.browser.receive(preview, blob);
    // The run stops: its owner keeps the newest image; this canvas keeps no copy.
    f.owned.set(preview.token, blob);
    const shown = f.loads.findIndex((load) => load.input.preview);
    expect(shown).toBeGreaterThanOrEqual(0);
    await f.ready(shown, { width: 512, height: 288 });
    // Another tab: the preview's bytes are retired with it.
    f.selection.apply(f.view, f.catalog, {
      type: 'select',
      selection: { sourceId: f.catalog.entries[1]!.source.id, batchIndex: 0 },
    });
    f.browser.reconcile(f.plan());
    expect(f.loads[shown]?.released).toBe(true);
    const before = f.loads.length;
    // Back on the stage's tab, with no further frame coming: its newest preview shows again.
    f.selection.apply(f.view, f.catalog, {
      type: 'select',
      selection: { sourceId: f.catalog.entries[0]!.source.id, batchIndex: 0 },
    });
    f.browser.reconcile(f.plan(f.catalog, preview));
    const again = f.loads.slice(before).find((load) => load.input.preview);
    expect(again).toBeDefined();
    expect(again?.input.payload).toEqual({ kind: 'preview', blob });
    expect(f.browser.previewStarted).toBe(true);
    f.browser.dispose();
  });

  test('never shows a preview again that its owner no longer hands out', async () => {
    const f = fixture();
    const preview = f.preview(7);
    f.browser.reconcile(f.plan(f.catalog, preview));
    f.browser.receive(preview, new Blob(['preview']));
    const shown = f.loads.findIndex((load) => load.input.preview);
    await f.ready(shown, { width: 512, height: 288 });
    f.selection.apply(f.view, f.catalog, {
      type: 'select',
      selection: { sourceId: f.catalog.entries[1]!.source.id, batchIndex: 0 },
    });
    f.browser.reconcile(f.plan());
    const before = f.loads.length;
    // Back on the running stage: only its next live frame shows; the old one never returns.
    f.selection.apply(f.view, f.catalog, {
      type: 'select',
      selection: { sourceId: f.catalog.entries[0]!.source.id, batchIndex: 0 },
    });
    f.browser.reconcile(f.plan(f.catalog, preview));
    expect(f.loads.slice(before).some((load) => load.input.preview)).toBe(false);
    f.browser.dispose();
  });

  test('retains outgoing pixels until replacement but withdraws a deleted source immediately', async () => {
    const f = fixture();
    f.browser.reconcile(f.plan());
    await f.ready(0);
    f.selection.apply(f.view, f.catalog, {
      type: 'select',
      selection: { sourceId: f.catalog.entries[1]!.source.id, batchIndex: 0 },
    });
    f.browser.reconcile(f.plan());
    expect(f.resources.read()[0]?.frame).not.toBeNull();
    expect(f.loads[0]?.released).toBe(false);
    const deleted = { ...f.catalog, entries: f.catalog.entries.slice(1) };
    f.browser.reconcile(f.plan(deleted));
    expect(f.resources.read()[0]?.frame).toBeNull();
    expect(f.loads[0]?.released).toBe(true);
    f.browser.dispose();
  });

  test('releases every prior-generation frame before a same-ID workflow replacement', async () => {
    const f = fixture();
    f.browser.reconcile(f.plan());
    await f.ready(0);
    const replacement = canvasCatalogFixture(1, 1);
    f.selection.reconcile(f.view, replacement);
    f.browser.reconcile(f.plan(replacement));
    expect(f.loads[0]?.released).toBe(true);
    expect(f.resources.read().every((slot) => slot.frame === null)).toBe(true);
    f.browser.dispose();
  });

  test('approves measured unknown finals without retaining rejected handles and recovers scoped geometry', async () => {
    const f = fixture();
    const unknown = {
      ...f.catalog,
      entries: f.catalog.entries.map((entry) => ({
        ...entry,
        items: entry.items.map((item) => ({ ...item, dimensions: null })),
      })),
    };
    f.browser.reconcile(f.plan(unknown));
    await f.ready(0, { width: 16384, height: 8192 });
    expect(f.loads[0]?.released).toBe(true);
    expect(f.resources.read()[0]?.status.state).toBe('budget');
    f.browser.admit();
    expect(f.loads).toHaveLength(2);
    await f.ready(1, { width: 16384, height: 8192 });
    expect(f.resources.read()[0]?.status.state).toBe('ready');
    expect(f.allowances.dimensions(f.view, 0, unknown.entries[0]!.items[0]!.id)).toEqual({
      width: 16384,
      height: 8192,
    });
    f.browser.dispose();
    expect(f.budget.estimatedBytes).toBe(0);
    expect(f.errors).toEqual([]);
  });
});

test('a stage first frame taken before its tab was chosen shows from the owner once the plan names it', () => {
  const f = fixture();
  const preview = f.preview(7);
  const blob = new Blob(['preview']);
  f.browser.reconcile(f.plan());
  // The frame arrives before the plan names its preview: refused, nothing loads.
  f.browser.receive(preview, blob);
  expect(f.loads.some((load) => load.input.preview)).toBe(false);
  f.owned.set(preview.token, blob);
  f.browser.reconcile(f.plan(f.catalog, preview));
  expect(f.loads.find((load) => load.input.preview)?.input.payload).toEqual({
    kind: 'preview',
    blob,
  });
  f.browser.dispose();
});
