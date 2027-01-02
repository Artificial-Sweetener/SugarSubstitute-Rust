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
/** Exercise the submitted Cube routes, result owners and scene selection as one ordered stream. */

import { workflowResultsFixture } from '../../execution/support/workflow_results.js';
import { buildCubeOutputExecutionId } from '../../../frontend/comfyui/ui/cube/execution/CubeOutputExecutionIdentity.js';
import { decodeComfyPromptSources } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyPromptSourceDecoder.js';
import { decodeComfyWorkflowSources } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyWorkflowSourceDecoder.js';
import { ComfyWorkflowPreviewDelivery } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyWorkflowPreviewDelivery.js';
import { decodeComfyMedia } from '../../../frontend/comfyui/ui/execution/infrastructure/ComfyMediaDecoder.js';
import { promptId } from '../../../frontend/comfyui/ui/execution/domain/ExecutionIdentity.js';
import { canvasSceneCatalog } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasOutputCatalog.js';
import {
  canvasBatchGridCatalog,
  canvasSceneOpening,
} from '../../../frontend/comfyui/ui/output_canvas/application/CanvasContentSelection.js';
import { canvasOverviewWindow } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasOverviewWindow.js';
import { CanvasViewRegistry } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasViewRegistry.js';
import { CanvasSelectionController } from '../../../frontend/comfyui/ui/output_canvas/application/CanvasSelectionController.js';

const chain = [91, 33, 7];
const boundaries = chain.map((id) => buildCubeOutputExecutionId(id, 0));
const workflow = {
  nodes: chain
    .map((id, order) => ({
      id,
      order,
      type: 'cube',
      properties: { sugarcubes_kind: 'cube' },
    }))
    .reverse(),
  definitions: {
    subgraphs: [{ id: 'cube', outputs: [{ name: 'Image', type: 'IMAGE' }], nodes: [] }],
  },
};
const sources = decodeComfyWorkflowSources(workflow);
const submitted = decodeComfyPromptSources({
  workflow,
  output: Object.fromEntries(
    chain
      .flatMap((id, index) => [
        [`${id}:sample`, { class_type: 'KSampler' }],
        [`${id}:decode`, { class_type: 'VAEDecode' }],
        [
          boundaries[index]!,
          {
            class_type: 'SugarCubes.CubeOutput',
            inputs: { instance_id: String(id), value: [`${id}:decode`, 0] },
          },
        ],
      ])
      .reverse(),
  ),
});
const run = {
  id: 'group',
  scenes: ['dawn', 'noon'].map((key, order) => ({ key, title: key, order })),
};

/** Queue both jobs before either starts. Node ids and object iteration disagree with the workflow. */
function fixture() {
  const { results, ingestor, a } = workflowResultsFixture();
  const bytes = new Blob(['encoded'], { type: 'image/jpeg' });
  const delivery = new ComfyWorkflowPreviewDelivery(results, {
    error: () => {
      throw Error('preview delivery failed');
    },
  });
  const jobs = run.scenes.map(({ key }) => {
    const id = promptId(key);
    const context = ingestor.submitting({
      session: a.session,
      sources: submitted,
      scene: { run, key },
    });
    ingestor.accepted(context, id);
    return {
      start: () => ingestor.started(id),
      preview(stage: number) {
        const source = ingestor.resolveSource(id, [`${chain[stage]}:sample`]);
        if (!source) throw Error('Sampler not attributed');
        delivery.deliver(source, bytes);
      },
      final(stage: number, tag = 'image') {
        const media = decodeComfyMedia({
          images: [
            { filename: `${key}-${stage}-${tag}.png`, type: stage === 0 ? 'temp' : 'output' },
          ],
        });
        if (!media) throw Error('Final not decoded');
        return ingestor.final({
          promptId: id,
          executionPaths: [boundaries[stage]!],
          ...media,
          merge: false,
        });
      },
      end: (status: 'complete' | 'cancelled' | 'error') => ingestor.terminal(id, status),
    };
  });
  const result = () => results.read(a.session.sessionId)!;
  const catalog = (scene: string | null = null, inventory = sources) =>
    canvasSceneCatalog(result(), inventory, null, scene);
  const grid = () =>
    canvasOverviewWindow(canvasBatchGridCatalog(catalog(), null, true), 800, 600, 0);
  const dawn = jobs[0]!;
  dawn.start();
  return {
    dawn,
    noon: jobs[1]!,
    result,
    catalog,
    grid,
    delivery,
    clear: () => results.clearPreview(a.session.sessionId),
    dispose: () => {
      delivery.dispose();
      ingestor.dispose();
      results.dispose();
    },
  };
}

/** Enumerate every arrival order of the two events for each stage, including all prefixes. */
function* permutations(events: number[]): Generator<number[]> {
  if (!events.length) yield [];
  for (const event of events) {
    for (const rest of permutations(events.filter((value) => value !== event)))
      yield [event, ...rest];
  }
}

test('all 720 three-Cube delivery orders advance monotonically and preserve every source', () => {
  const ids = sources.filter((source) => source.cubeImage).map((source) => source.id);
  expect(ids).toHaveLength(3);
  expect(submitted.filter((source) => source.cubeImage).map((source) => source.id)).toEqual(
    [...ids].reverse(),
  );
  let count = 0;
  for (const events of permutations([0, 1, 2, 3, 4, 5])) {
    const f = fixture();
    let peak = -1;
    let slot: string | undefined;
    const actual: string[] = [];
    const expected: string[] = [];
    for (const event of events) {
      const index = Math.floor(event / 2);
      if (event % 2) f.dawn.final(index);
      else f.dawn.preview(index);
      peak = Math.max(peak, event);
      const cells = f.grid().cells;
      const cell = cells[0]!;
      slot ??= cell.key;
      actual.push(
        [
          cells.length,
          cell.key === slot,
          cell.selection.sourceId,
          cell.preview,
          cell.item?.file.filename,
        ].join('/'),
      );
      const stage = Math.floor(peak / 2);
      expected.push(
        [
          1,
          true,
          ids[stage],
          peak % 2 === 0,
          peak % 2 === 0 ? undefined : `dawn-${stage}-image.png`,
        ].join('/'),
      );
    }
    expect({ events, actual }).toEqual({ events, actual: expected });
    expect(f.catalog('dawn').entries.map((entry) => entry.source.id)).toEqual(ids);
    f.dispose();
    count++;
  }
  expect(count).toBe(720);
});

test('opening All and a chosen scene agree after edits, previews, retries and a later job', () => {
  const f = fixture();
  const ids = sources.filter((source) => source.cubeImage).map((source) => source.id);
  const edited = sources.map((source) => ({ ...source, order: sources.length - source.order }));
  const views = new CanvasViewRegistry(() => 'chained');
  const view = views.create(f.catalog().sessionId).viewId;
  const controller = new CanvasSelectionController(views, { latestOrder: () => 0 });
  const check = (stage: number, preview: boolean) => {
    const catalog = f.catalog(null, edited);
    controller.reconcile(view, catalog);
    const scene = catalog.result.scenes!.scenes[0]!;
    expect(canvasSceneOpening(catalog, scene)?.selection.sourceId).toBe(ids[stage]);
    expect(catalog.entries[0]?.source.id).toBe(ids[stage]);
    expect(controller.preview(view, catalog)?.sourceId).toBe(preview ? ids[stage] : undefined);
    expect(views.read(view)).toMatchObject({
      mode: 'overview',
      follow: 'auto',
      scene: null,
      selection: { sourceId: ids[stage] },
    });
  };
  expect(f.grid().count).toBe(0);
  f.dawn.preview(0);
  check(0, true);
  f.dawn.final(0);
  check(0, false);
  f.dawn.preview(1);
  const live = f.result().preview!;
  check(1, true);
  f.dawn.preview(0);
  expect(f.result().preview).toBe(live);
  expect(f.delivery.frame(live)).not.toBeNull();
  f.dawn.final(2);
  check(2, false);
  expect(f.delivery.frame(live)).toBeNull();
  f.dawn.final(1, 'late');
  f.dawn.preview(1);
  f.dawn.final(0, 'late');
  check(2, false);
  f.dawn.final(2, 'updated');
  expect(f.grid().cells[0]?.item?.file.filename).toBe('dawn-2-updated.png');
  f.dawn.end('complete');
  f.noon.start();
  expect(f.grid().count).toBe(1);
  f.noon.preview(0);
  expect(f.grid().cells.map((cell) => cell.selection.sourceId)).toEqual([ids[2], ids[0]]);
  controller.apply(view, f.catalog(), { type: 'select-scene', scene: 'dawn' });
  expect(views.read(view)).toMatchObject({ scene: 'dawn', selection: { sourceId: ids[2] } });
  f.noon.preview(2);
  expect(controller.preview(view, f.catalog('dawn'))).toBeNull();
  expect(controller.items(view, f.catalog('dawn')).primary?.file.filename).toBe(
    'dawn-2-updated.png',
  );
  expect(f.catalog('dawn').entries).toHaveLength(3);
  f.dispose();
});

test('a late history result replaces an incomplete stage without taking the next scene over', () => {
  const f = fixture();
  f.dawn.final(0);
  f.dawn.preview(2);
  f.dawn.end('complete');
  expect(f.grid().cells[0]).toMatchObject({ preview: true, availability: 'incomplete' });
  f.noon.start();
  expect(f.grid().cells.map((cell) => cell.scene)).toEqual(['dawn']);
  expect(f.grid().cells[0]).toMatchObject({ preview: false, availability: 'incomplete' });
  f.noon.preview(1);
  const current = f.result().preview;
  f.dawn.final(2, 'history');
  expect(f.result().preview).toBe(current);
  expect(
    f
      .grid()
      .cells.map((cell) => [cell.scene, cell.item?.file.filename, cell.availability, cell.preview]),
  ).toEqual([
    ['dawn', 'dawn-2-history.png', undefined, false],
    ['noon', undefined, undefined, true],
  ]);
  f.dispose();
});

test.each([
  ['cancelled', 'Cancelled'],
  ['error', 'Failed'],
  ['complete', 'Incomplete'],
] as const)(
  '%s without an upscale preserves the base and labels it %s even when previews are disabled',
  (status, label) => {
    const f = fixture();
    f.dawn.final(0);
    f.dawn.end(status);
    expect(f.grid().cells[0]).toMatchObject({
      label: `dawn · ${label}`,
      item: { file: { filename: 'dawn-0-image.png' } },
    });
    f.noon.start();
    f.noon.final(2);
    f.noon.end('complete');
    expect(f.grid().cells.map((cell) => cell.label)).toEqual([`dawn · ${label}`, 'noon']);
    f.dispose();
  },
);

test('evicting preview bytes does not reopen earlier lanes or leak the previous scene', () => {
  const f = fixture();
  f.dawn.preview(2);
  f.clear();
  f.dawn.preview(1);
  expect(f.result().preview).toBeNull();
  f.dawn.preview(2);
  expect(f.grid().cells[0]?.preview).toBe(true);
  f.dawn.end('error');
  f.noon.start();
  expect(f.grid().count).toBe(0);
  f.noon.preview(0);
  expect(f.grid().cells.map((cell) => cell.scene)).toEqual(['noon']);
  f.dispose();
});
