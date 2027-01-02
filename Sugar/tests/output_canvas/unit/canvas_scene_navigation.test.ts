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
/** Prove the output scene picker's All overview and per-scene navigation, as in Substitute. */

import { CanvasViewRegistry } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasViewRegistry.js';
import { CanvasSelectionController } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasSelectionController.js';
import { canvasSceneCatalog } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasOutputCatalog.js';
import { canvasDisplayPlan } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasDisplayPlan.js';
import { canvasBatchGridCatalog } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasContentSelection.js';
import {
  canvasOverviewSceneCommand,
  canvasOverviewWindow,
} from '../../../frontend/comfyui/ui/output_canvas/application/CanvasOverviewWindow.js';
import type { WorkflowResultSession } from '../../../frontend/comfyui/ui/execution/domain/WorkflowResultSession.js';
import type { WorkflowOutputSet } from '../../../frontend/comfyui/ui/execution/domain/WorkflowOutput.js';
import { canvasCatalogFixture, canvasSources } from '../support/CanvasCatalogFixture.js';

/** Give each scene its own run's copy of the fixture outputs; `empty` scenes have none yet. */
function sceneResult(empty: readonly string[] = []): WorkflowResultSession {
  const base = canvasCatalogFixture(1).result;
  const scenes = [
    { key: 'morning', title: 'Morning', order: 0 },
    { key: 'night', title: 'Night', order: 1 },
    { key: 'dusk', title: 'Dusk', order: 2 },
  ];
  const outputs = (scene: string, run: number): WorkflowOutputSet[] =>
    base.outputs.map((output) => ({
      ...output,
      items: output.items.map((item) => ({
        ...item,
        id: `${item.id}:${scene}` as typeof item.id,
        provenance: { ...item.provenance, runOrder: run },
        file: { ...item.file, filename: `${scene}.png` },
      })),
    }));
  return {
    ...base,
    runOrder: 3,
    scenes: {
      id: 'scene-run',
      running: 'dusk',
      scenes: scenes.map((scene, index) => ({
        ...scene,
        emptyReason: empty.includes(scene.key) ? 'pending' : 'missing',
        outputs: empty.includes(scene.key) ? [] : outputs(scene.key, index + 1),
      })),
    },
  };
}

/** Create one view around the scene results. */
function fixture(result = sceneResult()) {
  let identity = 0;
  const views = new CanvasViewRegistry(() => String(++identity));
  const selection = new CanvasSelectionController(views, { latestOrder: () => 0 });
  const view = views.create(
    canvasSceneCatalog(result, canvasSources(), null, null).sessionId,
  ).viewId;
  const catalog = () => canvasSceneCatalog(result, canvasSources(), null, views.read(view).scene);
  return { views, selection, view, catalog };
}

test('All packs only presentable scenes while the picker retains every title', () => {
  const catalog = canvasSceneCatalog(sceneResult(['dusk']), canvasSources(), null, null);
  expect(catalog.sceneOverview).toBe(true);
  expect(catalog.scenes).toEqual([
    { key: 'morning', title: 'Morning', available: true },
    { key: 'night', title: 'Night', available: true },
    { key: 'dusk', title: 'Dusk', available: false },
  ]);
  expect(catalog.entries.map((entry) => [entry.scene, entry.items[0]?.file.filename])).toEqual([
    ['morning', 'morning.png'],
    ['night', 'night.png'],
    ['dusk', undefined],
  ]);
  const window = canvasOverviewWindow(canvasBatchGridCatalog(catalog, null, true), 800, 600, 0);
  expect(window.cells.map((cell) => cell.label)).toEqual(['Morning', 'Night']);
  expect(new Set(window.cells.map((cell) => cell.key)).size).toBe(2);
  expect(canvasOverviewSceneCommand(window.cells[1]!)).toEqual({
    type: 'select-scene',
    scene: 'night',
  });
});

test('a lone result fills All, keeps its scene identity as earlier results arrive, and cannot cross runs', () => {
  const onlyNight = sceneResult(['morning', 'dusk']);
  const project = (result: WorkflowResultSession) => {
    const catalog = canvasSceneCatalog(result, canvasSources(), null, null);
    return canvasOverviewWindow(canvasBatchGridCatalog(catalog, null, true), 800, 600, 0);
  };
  expect(project(sceneResult(['morning', 'night', 'dusk'])).count).toBe(0);
  const single = project(onlyNight);
  expect(single.cells.map((cell) => cell.scene)).toEqual(['night']);
  expect(single.columns).toBe(1);
  const filled = project(sceneResult());
  expect(filled.cells.map((cell) => cell.scene)).toEqual(['morning', 'night', 'dusk']);
  expect(filled.cells[1]?.key).toBe(single.cells[0]?.key);
  expect(filled.cellHeight).toBeLessThan(single.cellHeight);
  const next = project({ ...onlyNight, scenes: { ...onlyNight.scenes!, id: 'another-run' } });
  expect(next.cells[0]?.key).not.toBe(single.cells[0]?.key);
});

test('a scene that was not queued has no place in the overview and stays unavailable', () => {
  const result = sceneResult(['morning', 'dusk']);
  const run = result.scenes!;
  const scenes = run.scenes.map((scene) =>
    scene.key === 'morning' ? { ...scene, emptyReason: 'unqueued' as const } : scene,
  );
  const catalog = canvasSceneCatalog(
    { ...result, scenes: { ...run, scenes } },
    canvasSources(),
    null,
    null,
  );
  expect(catalog.entries.map((entry) => entry.scene)).toEqual(['night', 'dusk']);
  expect(catalog.scenes?.map((scene) => [scene.key, scene.available])).toEqual([
    ['morning', false],
    ['night', true],
    ['dusk', false],
  ]);
});

test('a chosen scene shows only its own outputs as sources', () => {
  const catalog = canvasSceneCatalog(sceneResult(), canvasSources(), null, 'night');
  expect(catalog.sceneOverview).toBe(false);
  expect(catalog.entries).toHaveLength(3);
  expect(catalog.entries.every((entry) => entry.items[0]?.file.filename === 'night.png')).toBe(
    true,
  );
});

test('a scene run opens on All; choosing a scene opens it and All returns to the overview', () => {
  const f = fixture();
  f.selection.reconcile(f.view, f.catalog());
  expect(f.views.read(f.view)).toMatchObject({ scene: null, mode: 'overview' });
  const plan = canvasDisplayPlan(
    f.views.read(f.view),
    f.catalog(),
    { primary: null, secondary: null },
    null,
  );
  expect(plan.grid.map((entry) => entry.scene)).toEqual(['morning', 'night', 'dusk']);
  f.selection.apply(f.view, f.catalog(), { type: 'select-scene', scene: 'night' });
  expect(f.views.read(f.view)).toMatchObject({
    scene: 'night',
    // The fixture's source holds a batch of three, so the scene opens on its batch grid.
    mode: 'overview',
    follow: 'manual',
    selection: { sourceId: canvasSources()[2]!.id, batchIndex: 0 },
  });
  f.selection.apply(f.view, f.catalog(), { type: 'select-scene', scene: null });
  expect(f.views.read(f.view)).toMatchObject({ scene: null, mode: 'overview' });
});

test('an automatic prompt transition never publishes an intermediate single-image view', () => {
  const result = sceneResult(['night', 'dusk']);
  const f = fixture(result);
  const modes: string[] = [];
  f.views.subscribe(f.view, (state) => modes.push(state.mode));
  for (const order of [1, 2, 3]) {
    const next = { ...result, ...canvasCatalogFixture(order).result, scenes: result.scenes };
    f.selection.reconcile(f.view, canvasSceneCatalog(next, canvasSources(), null, null));
  }
  expect(modes).toEqual(['overview']);
  expect(f.views.read(f.view)).toMatchObject({ follow: 'auto', scene: null, mode: 'overview' });
});

test('a scene with nothing to show cannot be chosen', () => {
  const f = fixture(sceneResult(['dusk']));
  f.selection.reconcile(f.view, f.catalog());
  f.selection.apply(f.view, f.catalog(), { type: 'select-scene', scene: 'dusk' });
  expect(f.views.read(f.view).scene).toBeNull();
});

test('the every-scene overview is the grid itself, for every renderer that projects a batch grid', () => {
  const catalog = canvasSceneCatalog(sceneResult(), canvasSources(), null, null);
  const selection = { sourceId: canvasSources()[0]!.id, batchIndex: 0 };
  for (const automatic of [true, false])
    expect(
      canvasBatchGridCatalog(catalog, selection, automatic).entries.map((entry) => entry.scene),
    ).toEqual(['morning', 'night', 'dusk']);
});

test('partial scene results keep their image and expose their terminal state in both views', () => {
  const original = sceneResult();
  const group = original.scenes!;
  const result: WorkflowResultSession = {
    ...original,
    scenes: {
      ...group,
      scenes: group.scenes.map((entry, index) => ({
        ...entry,
        emptyReason: index === 0 ? 'failed' : index === 1 ? 'cancelled' : 'missing',
      })),
    },
  };
  const overview = canvasSceneCatalog(result, canvasSources(), null, null);
  const labels = ['Morning · Failed', 'Night · Cancelled', 'Dusk'];
  expect(overview.entries.map((entry) => entry.summary.label)).toEqual(labels);
  expect(overview.entries.map((entry) => entry.items[0]?.file.filename)).toEqual([
    'morning.png',
    'night.png',
    'dusk.png',
  ]);
  const selected = canvasSceneCatalog(result, canvasSources(), null, 'morning');
  expect(selected.scenes?.map((entry) => entry.title)).toEqual(labels);
  expect(overview.scenes?.map((entry) => entry.key)).toEqual(['morning', 'night', 'dusk']);
});
