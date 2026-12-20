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
/**
 * Exercise the title descriptor shared by renaming, native drawing and workflow persistence.
 */
import { test, expect } from '../support/LiveComfy.js';
import { LINKED_IMAGES_WORKFLOW, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import type { ComfyGroup } from '../../../frontend/comfyui/ui/types/graph.js';
import type { CubeChromeGroupTitleHook } from '../../../frontend/comfyui/ui/overlays/CubeChromeGroupTitleHook.js';

test('a managed group rename survives native drawing, a failed draw and workflow serialization', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  const observed = await page.evaluate(
    async (workflow) => {
      const { app } = await import('/scripts/app.js');
      const root = '/extensions/SugarCubes/comfyui/ui/graph/';
      const {
        InstanceGroupPresenter,
      }: typeof import('../../../frontend/comfyui/ui/graph/InstanceGroupPresenter.js') =
        await import(root + 'InstanceGroupPresenter.js');
      const { getGraphGroups }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
        await import(root + 'GraphQuery.js');
      const {
        getGroupSugarcubes,
        setGroupSugarcubes,
        resolveInstanceDisplayName,
      }: typeof import('../../../frontend/comfyui/ui/graph/GroupMetadata.js') = await import(
        root + 'GroupMetadata.js'
      );
      const {
        snapshotGroup,
      }: typeof import('../../../frontend/comfyui/ui/graph/DirtySnapshotter.js') = await import(
        root + 'DirtySnapshotter.js'
      );
      const {
        syncInstanceAlias,
      }: typeof import('../../../frontend/comfyui/ui/graph/InstanceAliasSync.js') = await import(
        root + 'InstanceAliasSync.js'
      );
      const host = app as typeof app & { loadGraphData(data: unknown): Promise<void> };
      await host.loadGraphData(workflow);
      const { readGroupBounds }: typeof import('../../../frontend/comfyui/ui/graph/Bounds.js') =
        await import(root + 'Bounds.js');
      const group = getGraphGroups(app.graph).find((entry) => entry.title === 'Original');
      if (!group || !app.graph) throw new Error('Configured native group missing');
      const prototype = Object.getPrototypeOf(group) as {
        __sugarcubes_title_icon_renderer?: CubeChromeGroupTitleHook;
      };
      const renderer = prototype.__sugarcubes_title_icon_renderer;
      if (!renderer)
        throw new Error('SugarCubes title renderer missing on installed group prototype');
      const events: string[] = [];
      const presenter = new InstanceGroupPresenter({
        adapter: {},
        events: { emit: (event) => events.push(event) },
        requestDirtyRefresh: null,
      });
      const instance = {
        instanceId: 'compat-title',
        cubeId: 'Group Title',
        instanceAlias: 'Initial alias',
        defaultAlias: 'Default alias',
        cubeVersion: '',
        cubeRevisionRef: '',
        cubeDefinitionKey: '',
        targetModel: '',
        icon: null,
        nodes: [],
        markers: [],
        nodeIds: [],
        markerIds: [],
        markerLookup: { inputs: [], outputs: [] },
      };
      const vectors = [group.pos, group.size, group._bounding].map((value) => ({
        array: Array.isArray(value),
        buffer: ArrayBuffer.isView(value),
        coordinates: value ? Array.from(value as ArrayLike<number>) : null,
      }));
      const bounds = readGroupBounds(group);
      const prior = Object.getOwnPropertyDescriptor(group, 'title');
      group.__sugarcubes_imported = true;
      const fromNativeBounds = presenter.apply(instance, group, app.graph, undefined) === group;
      setGroupSugarcubes(group, {
        ...getGroupSugarcubes(group),
        managed: true,
        instance_id: instance.instanceId,
        bounds: { x: 50, y: 50, w: 640, h: 300 },
      });
      const fromSavedBounds = presenter.apply(instance, group, app.graph, undefined) === group;
      group.title = '  Edited title  ';
      group.title = ' Edited title ';
      const metadata = getGroupSugarcubes(group);
      const edited = {
        title: group.title,
        alias: metadata?.instance_alias,
        events: events.slice(),
      };
      syncInstanceAlias({ graph: app.graph, group, metadata, instanceAlias: 'Saved title' });
      const ctx = document.createElement('canvas').getContext('2d');
      if (!ctx) throw new Error('Canvas 2D context missing');
      const labels: string[] = [];
      const fillText = ctx.fillText.bind(ctx);
      ctx.fillText = (label, x, y) => {
        labels.push(label);
        fillText(label, x, y);
      };
      const args = [Reflect.get(app, 'canvas') as unknown, ctx];
      const descriptor = Object.getOwnPropertyDescriptor(group, 'title');
      const during: unknown[] = [];
      renderer.drawManagedGroupWithTitleIcon(
        group,
        function (...received) {
          during.push(this === group, received[0] === args[0], received[1] === ctx, this.title);
        },
        args,
      );
      const inherited = Object.create(group) as ComfyGroup;
      const error = new Error('controlled native draw failure');
      let propagated = false;
      try {
        renderer.drawManagedGroupWithTitleIcon(
          inherited,
          function () {
            during.push(this.title);
            throw error;
          },
          args,
        );
      } catch (caught) {
        propagated = caught === error;
      }
      const restored = Object.getOwnPropertyDescriptor(group, 'title');
      const serialize = group.serialize as () => { title: string };
      const saved = serialize.call(group).title;
      const reads: string[] = [];
      const probe = Object.create(group) as ComfyGroup;
      Object.defineProperty(probe, 'title', {
        get() {
          const next = reads.length % 2 ? '  second read  ' : 'first read';
          reads.push(next);
          return next;
        },
      });
      const captured = Object.getOwnPropertyDescriptor(group, 'title')?.set;
      presenter.dispose();
      captured?.call(group, 'Late alias');
      const released = Object.getOwnPropertyDescriptor(group, 'title');
      return {
        afterRelease: {
          sameGet: prior?.get === released?.get,
          sameSet: prior?.set === released?.set,
          title: group.title,
          persisted: serialize.call(group).title,
          imported: Object.hasOwn(group, '__sugarcubes_imported'),
        },
        setup: { vectors, bounds, fromNativeBounds, fromSavedBounds },
        edited,
        during,
        labels,
        saved,
        alias: metadata?.instance_alias,
        events,
        propagated,
        ownGetter: !!descriptor?.get && descriptor.get === restored?.get,
        ownSetter: !!descriptor?.set && descriptor.set === restored?.set,
        enumerable: restored?.enumerable,
        configurable: restored?.configurable,
        inherited: { own: Object.hasOwn(inherited, 'title'), title: inherited.title },
        display: resolveInstanceDisplayName({ group: probe }),
        snapshot: snapshotGroup(probe, false)?.title,
        reads,
      };
    },
    {
      ...LINKED_IMAGES_WORKFLOW,
      groups: [{ id: 7, title: 'Original', bounding: [50, 50, 640, 300], flags: {} }],
    },
  );
  await info.attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  expect
    .soft(
      observed.setup,
      'The native group rectangle must reach the presenter before it binds the title watcher',
    )
    .toMatchObject({
      bounds: [50, 50, 640, 300],
      fromNativeBounds: true,
      fromSavedBounds: true,
    });
  expect
    .soft(observed.edited)
    .toEqual({ title: 'Edited title', alias: 'Edited title', events: ['cube:instances:refresh'] });
  expect.soft(observed.events).toEqual(['cube:instances:refresh']);
  expect.soft(observed.during).toEqual([true, true, true, '', '']);
  expect.soft(observed.labels.filter((label) => label === 'Saved title')).toEqual(['Saved title']);
  expect.soft(observed).toMatchObject({
    afterRelease: {
      sameGet: true,
      sameSet: true,
      title: 'Saved title',
      persisted: 'Saved title',
      imported: false,
    },
    saved: 'Saved title',
    alias: 'Saved title',
    propagated: true,
    ownGetter: true,
    ownSetter: true,
    enumerable: true,
    configurable: true,
    inherited: { own: false, title: 'Saved title' },
    display: 'second read',
    snapshot: '  second read  ',
    reads: ['first read', '  second read  ', 'first read', '  second read  '],
  });
});
