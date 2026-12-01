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
/** Verify writers sharing Comfy's live metadata and its native save/load boundary. */
import { test, expect } from '../support/LiveComfy.js';
import { waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import type { ComfyGraph } from '../../../frontend/comfyui/ui/types/graph.js';

test('input selection, relation edits and SugarScript share graph extras across save, reopen and rollback', async ({
  loaded: page,
}) => {
  await waitForWorkflowRestore(page);
  const measured = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    type Graph = ComfyGraph & {
      extra?: Record<string, unknown>;
      serialize(): Record<string, unknown>;
    };
    const host = app as unknown as { graph: Graph; loadGraphData(data: unknown): Promise<void> };
    const base = '/extensions/SugarCubes/comfyui/ui/';
    const {
      SugarScriptWorkflowCompanion,
    }: typeof import('../../../frontend/comfyui/ui/sugarscript/SugarScriptWorkflowCompanion.js') =
      await import(base + 'sugarscript/SugarScriptWorkflowCompanion.js');
    const {
      ComfyWorkflowInputState,
    }: typeof import('../../../frontend/comfyui/ui/input_canvas/infrastructure/ComfyWorkflowInputState.js') =
      await import(base + 'input_canvas/infrastructure/ComfyWorkflowInputState.js');
    const {
      NativeRelationWorkflowPort,
    }: typeof import('../../../frontend/comfyui/ui/relations/infrastructure/NativeRelationWorkflowPort.js') =
      await import(base + 'relations/infrastructure/NativeRelationWorkflowPort.js');
    const inputs = new ComfyWorkflowInputState(
      () => host.graph,
      () => 'compat-extra',
      () => [],
      () => {},
    );
    const relations = new NativeRelationWorkflowPort(
      () => host.graph,
      document,
      console,
      () => null,
    );
    const sibling = { label: 'keep' };
    const initial = { custom_pack: sibling };
    host.graph.extra = initial;
    const id = inputs.workflow(true);
    if (!id) throw new Error('Workflow input identity missing');
    inputs.write(id, { route: 'output', surface: 'image-a', mask: 'mask-a' });
    const inputsBag = host.graph.extra;
    const state = relations.load();
    state.localNodeModes['compat-extra-node'] = 4;
    relations.save(state);
    const relationInPlace = host.graph.extra === inputsBag;
    const companion = new SugarScriptWorkflowCompanion(host.graph);
    const snapshot = companion.capture();
    const beforeRollback = JSON.parse(JSON.stringify(snapshot.value ?? null)) as unknown;
    companion.attach('compatibility source', 'compat-hash');
    const replaced = host.graph.extra !== inputsBag;
    const siblingRetained = host.graph.extra?.custom_pack === sibling;
    const liveRelationMode = relations.load().localNodeModes['compat-extra-node'];
    const originalGraph = host.graph;
    companion.restore(snapshot);
    const restored = host.graph.extra;
    const exactRollback = restored === snapshot.value;
    let holder: object | null = originalGraph;
    let descriptor: PropertyDescriptor | undefined;
    while (holder && !(descriptor = Object.getOwnPropertyDescriptor(holder, 'extra'))) {
      holder = Object.getPrototypeOf(holder) as object | null;
    }
    const nativeSlot = descriptor && {
      holder: holder === originalGraph ? 'instance' : 'prototype',
      form: 'value' in descriptor ? 'data' : 'accessor',
      getter: typeof descriptor.get,
      setter: typeof descriptor.set,
    };
    const afterRollback = JSON.parse(JSON.stringify(restored ?? null)) as unknown;
    const rollbackOwnerMatches = host.graph === originalGraph;
    companion.attach('compatibility source', 'compat-hash');
    const workflow = JSON.parse(JSON.stringify(host.graph.serialize())) as {
      extra: Record<string, unknown>;
    };
    await host.loadGraphData(workflow);
    const saved = host.graph.extra;
    const inherited = { extra: { foreign: true } };
    const borrowed = Object.create(inherited) as { extra?: Record<string, unknown> };
    const temporary = new SugarScriptWorkflowCompanion(borrowed);
    const before = temporary.capture();
    temporary.attach('temporary', 'temporary-hash');
    temporary.restore(before);
    const events: string[] = [];
    let installed: unknown;
    const changing = {
      get extra() {
        events.push('read');
        return events.length === 1 ? { stale: true } : { fresh: true };
      },
      set extra(value: unknown) {
        events.push('write');
        installed = value;
      },
    };
    new SugarScriptWorkflowCompanion(changing).attach('ordered', 'hash');
    return {
      id,
      inputReplaced: inputsBag !== initial,
      relationInPlace,
      replaced,
      siblingRetained,
      exactRollback,
      snapshotOwned: snapshot.present,
      beforeRollback,
      afterRollback,
      rollbackOwnerMatches,
      nativeSlot,
      selection: inputs.read(id),
      sibling: saved?.custom_pack,
      source: saved?.sugarcubes_sugarscript,
      liveRelationMode,
      orphanModeAfterReopen: relations.load().localNodeModes['compat-extra-node'] ?? null,
      relationKey: Object.keys(workflow.extra).filter((key) => key.includes('relation')),
      inheritedRollback: !Object.hasOwn(borrowed, 'extra') && borrowed.extra === inherited.extra,
      events,
      usedFreshValue:
        !!installed &&
        typeof installed === 'object' &&
        'fresh' in installed &&
        !('stale' in installed),
    };
  });
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(measured),
    contentType: 'application/json',
  });
  expect
    .soft(
      measured.afterRollback,
      'Rolling back removes the tentative script and restores all prior metadata',
    )
    .toEqual(measured.beforeRollback);
  expect(measured).toMatchObject({
    id: 'workflow-compat-extra',
    inputReplaced: true,
    relationInPlace: true,
    replaced: true,
    siblingRetained: true,
    exactRollback: true,
    rollbackOwnerMatches: true,
    selection: { route: 'output', surface: 'image-a', mask: 'mask-a' },
    sibling: { label: 'keep' },
    source: {
      schema: 1,
      state: 'synchronized',
      synchronization: {
        method: 'compiled_native_plan',
        version: 'sugarscript-native-plan-v1',
        source_semantic_hash: 'compat-hash',
      },
      source: 'compatibility source',
    },
    liveRelationMode: 4,
    orphanModeAfterReopen: null,
    relationKey: ['sugarcubes_relations'],
    inheritedRollback: true,
    events: ['read', 'read', 'write'],
    usedFreshValue: true,
  });
});
