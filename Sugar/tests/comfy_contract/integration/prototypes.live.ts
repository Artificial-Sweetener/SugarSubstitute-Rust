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
/** Observe the upstream methods SugarCubes replaces before its extension modules execute. */
import { readFile } from 'node:fs/promises';
import { LINKED_IMAGES_WORKFLOW, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import type { ComfyGraph, ComfyGroup } from '../../../frontend/comfyui/ui/types/graph.js';
import type { Page } from '@playwright/test';
import { test as installed, expect } from '../support/LiveComfy.js';

/** Isolate one native canvas from extension scripts while Comfy loads its real host modules. */
const test = installed.extend<{ unpatchedHost: Page }>({
  unpatchedHost: async ({ page }, use, info) => {
    const scripts = '**/extensions/SugarCubes/**';
    const extensionScript = (url: URL) =>
      url.pathname.startsWith('/extensions/SugarCubes/') && url.pathname.endsWith('.js');
    await page.route(scripts, (route) =>
      extensionScript(new URL(route.request().url()))
        ? route.fulfill({ contentType: 'text/javascript', body: 'export {};' })
        : route.continue(),
    );
    try {
      await Promise.all([
        page.waitForRequest((request) => extensionScript(new URL(request.url())), {
          timeout: info.timeout,
        }),
        page.goto('/', { waitUntil: 'domcontentloaded' }),
      ]);
      await use(page);
    } finally {
      await page.unrouteAll({ behavior: 'wait' });
    }
  },
});

test('upstream LiteGraph prototypes retain their native descriptors before SugarCubes installs its hooks', async ({
  unpatchedHost: page,
}) => {
  const ledger: Record<string, string[]> = JSON.parse(
    await readFile(new URL('../support/host-dependencies.json', import.meta.url), 'utf8'),
  );
  const prefix = 'host prototype member ';
  const members = [
    ...new Set(
      Object.values(ledger)
        .flat()
        .filter((entry) => entry.startsWith(prefix))
        .map((entry) => entry.slice(prefix.length)),
    ),
  ].sort();
  expect(members).toEqual(
    expect.arrayContaining([
      'LGraphGroup.draw',
      'LGraphGroup.serialize',
      'LGraphGroup.configure',
      'LGraphNode.collapse',
      'LGraphCanvas.drawForeground',
    ]),
  );
  const descriptors = await page.evaluate((members) => {
    const result: Record<string, Record<string, string>> = {};
    for (const member of members) {
      const [name, key] = member.split('.') as [string, string];
      const root = window.LiteGraph;
      const constructor: unknown = root && Reflect.get(root, name);
      const prototype: unknown = typeof constructor === 'function' ? constructor.prototype : null;
      const observations = (result[name] ??= {});
      if (!prototype || typeof prototype !== 'object') {
        observations[key] = 'absent prototype';
        continue;
      }
      let holder: object | null = prototype;
      let descriptor: PropertyDescriptor | undefined;
      while (holder && !(descriptor = Object.getOwnPropertyDescriptor(holder, key)))
        holder = Object.getPrototypeOf(holder) as object | null;
      if (!descriptor) {
        observations[key] = 'absent member';
        continue;
      }
      const shape =
        'value' in descriptor
          ? [typeof descriptor.value, descriptor.writable ? 'writable' : 'readonly']
          : ['accessor', 'get=' + typeof descriptor.get, 'set=' + typeof descriptor.set];
      observations[key] = [
        holder === prototype ? 'own' : 'inherited',
        ...shape,
        descriptor.configurable ? 'configurable' : 'nonconfigurable',
        descriptor.enumerable ? 'enumerable' : 'nonenumerable',
      ].join(' ');
    }
    return result;
  }, members);
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(descriptors),
    contentType: 'application/json',
  });
  expect(JSON.stringify(descriptors, null, 2)).toMatchSnapshot('native-prototypes.json');
});

test('group metadata round-trips through native configuration and reopening reconciles orphaned managed groups', async ({
  loaded: page,
}) => {
  await waitForWorkflowRestore(page);
  const expected = {
    managed: true,
    instance_id: 'compat-group',
    cube_id: 'Artificial-Sweetener/Base-Cubes/Compatibility.cube',
  };
  const ordinary = { managed: false, note: 'retained by the workflow owner' };
  const observed = await page.evaluate(
    async ({ workflow, expected, ordinary }) => {
      const { app } = await import('/scripts/app.js');
      const host = app as unknown as {
        graph: ComfyGraph & { serialize(): { groups: Record<string, unknown>[] } };
        loadGraphData(data: unknown): Promise<void>;
      };
      const graphModule = '/extensions/SugarCubes/comfyui/ui/graph/GraphQuery.js';
      const metadataModule = '/extensions/SugarCubes/comfyui/ui/graph/GroupMetadata.js';
      const { getGraphGroups }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
        await import(graphModule);
      const {
        setGroupSugarcubes,
        getGroupSugarcubes,
      }: typeof import('../../../frontend/comfyui/ui/graph/GroupMetadata.js') = await import(
        metadataModule
      );
      await host.loadGraphData(workflow);
      const groups = getGraphGroups(host.graph);
      const managed = groups.find((group) => group.title === 'Paint study');
      const normal = groups.find((group) => group.title === 'Notes');
      if (!managed || !normal) throw new Error('Comfy did not configure both graph groups.');
      const firstLoad = getGroupSugarcubes(normal);
      setGroupSugarcubes(managed, expected);
      setGroupSugarcubes(normal, ordinary);
      const saved = JSON.parse(JSON.stringify(host.graph.serialize())) as {
        groups: Record<string, unknown>[];
      };
      const serialized = saved.groups.find((group) => group.title === 'Paint study');
      const Group = Object.getPrototypeOf(managed).constructor as new () => ComfyGroup & {
        configure(data: unknown): void;
      };
      const configured = new Group();
      configured.configure(serialized);
      const assigned = { title: configured.title, metadata: getGroupSugarcubes(configured) };
      await host.loadGraphData(saved);
      const retained = getGraphGroups(host.graph).find((group) => group.title === 'Notes');
      return {
        firstLoad,
        serialized,
        assigned,
        ordinary: retained && { id: retained.id, metadata: getGroupSugarcubes(retained) },
      };
    },
    {
      workflow: {
        ...LINKED_IMAGES_WORKFLOW,
        groups: [
          { id: 7, title: 'Paint study', bounding: [50, 50, 640, 300], flags: {} },
          { id: 8, title: 'Notes', bounding: [750, 50, 180, 100], flags: {}, sugarcubes: ordinary },
        ],
      },
      expected,
      ordinary,
    },
  );
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  expect.soft(observed.firstLoad).toEqual(ordinary);
  expect.soft(observed.serialized).toMatchObject({
    id: 7,
    title: 'Paint study',
    bounding: [50, 50, 640, 300],
    sugarcubes: expected,
  });
  expect.soft(observed.assigned).toEqual({ title: 'Paint study', metadata: expected });
  expect.soft(observed.ordinary).toEqual({ id: 8, metadata: ordinary });
  await expect
    .poll(
      async () =>
        page.evaluate(async () => {
          const { app } = await import('/scripts/app.js');
          const url = '/extensions/SugarCubes/comfyui/ui/graph/GraphQuery.js';
          const {
            getGraphGroups,
          }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') = await import(url);
          return getGraphGroups(app.graph).map((group) => group.title);
        }),
      { message: 'Orphaned managed groups are removed while ordinary groups remain' },
    )
    .toEqual(['Notes']);
});

test('native group bounds preserve metadata precedence, sibling properties and coordinate buffers', async ({
  loaded: page,
}) => {
  await waitForWorkflowRestore(page);
  const observed = await page.evaluate(
    async (workflow) => {
      const { app } = await import('/scripts/app.js');
      const queryUrl = '/extensions/SugarCubes/comfyui/ui/graph/GraphQuery.js';
      const boundsUrl = '/extensions/SugarCubes/comfyui/ui/graph/CubeBounds.js';
      const { getGraphGroups }: typeof import('../../../frontend/comfyui/ui/graph/GraphQuery.js') =
        await import(queryUrl);
      const {
        writeCanonicalBounds,
      }: typeof import('../../../frontend/comfyui/ui/graph/CubeBounds.js') = await import(
        boundsUrl
      );
      const host = app as unknown as {
        graph: ComfyGraph;
        loadGraphData(workflow: unknown): Promise<void>;
      };
      await host.loadGraphData(workflow);
      const group = getGraphGroups(host.graph).find((entry) => entry.title === 'Bounds probe');
      if (!group) throw new Error('Comfy did not configure the bounds probe group');
      const first = { x: 62, y: 74, w: 410, h: 215 };
      const next = { x: 92, y: 104, w: 510, h: 315 };
      Reflect.deleteProperty(group, 'properties');
      writeCanonicalBounds({ group, bounds: first });
      const missing = {
        allocated: !!group.properties,
        attached: Object.hasOwn(group.properties ?? {}, 'sugarcubes'),
      };
      const bag = Object.assign([], { sibling: 'preserve', sugarcubes: 'malformed' as unknown });
      Reflect.set(group, 'properties', bag);
      const rejected = writeCanonicalBounds({ group, bounds: next });
      const nativeBounds = () => Array.from(group._bounding as ArrayLike<number>);
      const afterRejection = nativeBounds();
      const buffers = [group.pos, group.size, group._bounding];
      const writes: unknown[] = [];
      const metadata = {
        managed: false,
        get bounds() {
          return writes.at(-1);
        },
        set bounds(value: unknown) {
          writes.push(value);
        },
      };
      const explicit = writeCanonicalBounds({ group, metadata, bounds: next });
      const fallback = writeCanonicalBounds({ group, bounds: first });
      const saved = (group as ComfyGroup & { serialize(): Record<string, unknown> }).serialize();
      return {
        missing,
        rejected,
        afterRejection,
        explicitWrites: writes.filter((value) => value === explicit).length,
        fallbackWrites: writes.filter((value) => value === fallback).length,
        retainedBag: Object.is(group.properties, bag),
        sibling: bag.sibling,
        retainedMetadata: Object.is(bag.sugarcubes, metadata),
        retainedBuffers: buffers.map((value, index) =>
          Object.is(value, [group.pos, group.size, group._bounding][index]),
        ),
        finalBounds: nativeBounds(),
        savedBounds: saved.bounding,
        savedMetadata: saved.sugarcubes,
      };
    },
    {
      ...LINKED_IMAGES_WORKFLOW,
      groups: [{ id: 7, title: 'Bounds probe', bounding: [50, 50, 640, 300], flags: {} }],
    },
  );
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(observed),
    contentType: 'application/json',
  });
  expect(observed).toMatchObject({
    missing: { allocated: true, attached: false },
    rejected: null,
    afterRejection: [62, 74, 410, 215],
    explicitWrites: 2,
    fallbackWrites: 2,
    retainedBag: true,
    sibling: 'preserve',
    retainedMetadata: true,
    retainedBuffers: [true, true, true],
    finalBounds: [62, 74, 410, 215],
    savedBounds: [62, 74, 410, 215],
    savedMetadata: { managed: false, bounds: { x: 62, y: 74, w: 410, h: 215 } },
  });
});
