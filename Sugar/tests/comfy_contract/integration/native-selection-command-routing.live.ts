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

import { expect, test } from '../support/LiveComfy.js';
import { setting, importIntoBlank, waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import type { Page } from '@playwright/test';

interface MenuNode {
  id: number | string;
  title: string;
  type: string;
  flags: Record<string, unknown>;
  subgraph?: MenuGraph;
}
interface MenuGraph {
  _nodes: MenuNode[];
  add(n: MenuNode): void;
  convertToSubgraph(s: Set<MenuNode>): unknown;
}
interface MenuHost {
  graph: MenuGraph;
  canvas: {
    deselectAll(): void;
    selectItems(nodes: MenuNode[]): void;
    centerOnNode(n: MenuNode): void;
    selectedItems: Set<MenuNode>;
    getNodeMenuOptions(n: MenuNode): MenuEntry[];
    getCanvasMenuOptions(): MenuEntry[];
  };
}
type MenuEntry = { content?: string } | null;
interface MenuAttachment {
  owner: { dispose(): void; install(): void };
  node: MenuHost['canvas']['getNodeMenuOptions'];
  canvas: MenuHost['canvas']['getCanvasMenuOptions'];
  command?: unknown;
}
async function selectionFixture(page: Page) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  const attachments = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    const native = app as unknown as MenuHost;
    const dir = '/extensions/SugarCubes/comfyui/ui/affordance/';
    const getStore = (id: string) =>
      Reflect.get(
        document.querySelector('#vue-app')!,
        '__vue_app__',
      ).config.globalProperties.$pinia._s.get(id);
    const command = () => getStore('command').getCommand('Comfy.Graph.ConvertToSubgraph');
    const live: Record<string, MenuAttachment> = {};
    const restores: (() => void)[] = [];
    for (const name of ['ComfyCubeNativeMenuAdapter', 'ComfyCubeCommandAdapter']) {
      const module = await import(dir + name + '.js');
      const proto = module[name].prototype;
      const install = proto.install;
      proto.install = function (this: MenuAttachment['owner']) {
        live[name] = {
          owner: this,
          node: native.canvas.getNodeMenuOptions,
          canvas: native.canvas.getCanvasMenuOptions,
          command: command()?.function,
        };
        return install.call(this);
      };
      restores.push(() => {
        proto.install = install;
      });
    }
    return {
      live,
      command,
      stop: () => restores.forEach((fn) => fn()),
      binding: () =>
        getStore('keybinding')
          .getKeybindingsByCommandId('Comfy.Graph.ConvertToSubgraph')
          .map((x: { commandId: string; combo: Record<string, unknown> }) => ({
            id: x.commandId,
            ...x.combo,
          })),
    };
  });
  await importIntoBlank(page, 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch');
  await attachments.evaluate((x) => x.stop());
  const nodes = await page.evaluateHandle(async () => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as MenuHost;
    const cube = h.graph._nodes[0]!;
    const ordinary = window.LiteGraph!.createNode('EmptyLatentImage') as unknown as MenuNode;
    ordinary.title = 'Menu neighbor';
    h.graph.add(ordinary);
    const select = (nodes: MenuNode[], center: MenuNode) => {
      h.canvas.deselectAll();
      h.canvas.selectItems(nodes);
      h.canvas.centerOnNode(center);
    };
    return { h, cube, ordinary, select };
  });
  const open = async (mixed: boolean) => {
    const selection = await nodes.evaluate(({ cube, ordinary, select, h }, mixed) => {
      const target = mixed ? cube : ordinary;
      select(mixed ? [cube, ordinary] : [ordinary], target);
      return {
        id: String(target.id),
        selected: [...h.canvas.selectedItems].map((n) => String(n.id)),
      };
    }, mixed);
    const root = page.locator('.lg-node[data-node-id="' + selection.id + '"]').first();
    await root
      .locator('.sugarcubes-cube-face__header:visible,.lg-node-header:visible')
      .first()
      .click({ button: 'right', position: { x: 22, y: 10 } });
    const menu = page
      .locator('[role=menu]:visible,.p-contextmenu:visible,.litecontextmenu:visible')
      .last();
    await expect(menu).toBeVisible();
    return {
      selection,
      menu,
      rows: (await menu.innerText())
        .split('\n')
        .map((t) => t.trim())
        .filter(Boolean),
    };
  };
  return { attachments, nodes, open };
}

test(
  'installed LiteGraph final menus release their native actions and follow a changed selection',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { attachments, nodes, open } = await selectionFixture(page);
    const details = await nodes.evaluate(({ h, cube, ordinary, select }, lease) => {
      const attached = lease.live.ComfyCubeNativeMenuAdapter;
      if (!attached) return { available: false } as const;
      const names = (entries: MenuEntry[]) =>
        entries.flatMap((x) => (x?.content ? [x.content] : []));
      const read = () => ({
        cube: names(h.canvas.getNodeMenuOptions(cube)),
        ordinary: names(h.canvas.getNodeMenuOptions(ordinary)),
        graph: names(h.canvas.getCanvasMenuOptions()),
      });
      select([cube, ordinary], cube);
      const mixed = read();
      select([cube], cube);
      const lone = read();
      select([ordinary], ordinary);
      const single = read();
      const unfiltered = names(attached.node.call(h.canvas, ordinary));
      select([cube, ordinary], cube);
      // A later extension can retain both filters across a workflow change.
      const heldNode = h.canvas.getNodeMenuOptions;
      const heldCanvas = h.canvas.getCanvasMenuOptions;
      const peerNode = (node: MenuNode) => heldNode.call(h.canvas, node);
      const peerCanvas = () => heldCanvas.call(h.canvas);
      h.canvas.getNodeMenuOptions = peerNode;
      h.canvas.getCanvasMenuOptions = peerCanvas;
      attached.owner.dispose();
      try {
        const keptPeer = () =>
          h.canvas.getNodeMenuOptions === peerNode && h.canvas.getCanvasMenuOptions === peerCanvas;
        const peerAfter = keptPeer();
        const retired = read();
        attached.owner.install();
        const reapplied = read();
        attached.owner.dispose();
        const peerBefore = keptPeer();
        h.canvas.getNodeMenuOptions = attached.node;
        h.canvas.getCanvasMenuOptions = attached.canvas;
        attached.owner.install();
        attached.owner.dispose();
        return {
          available: true,
          mixed,
          lone,
          single,
          unfiltered,
          peerAfter,
          retired,
          reapplied,
          peerBefore,
          released: read(),
          same: [
            h.canvas.getNodeMenuOptions === attached.node,
            h.canvas.getCanvasMenuOptions === attached.canvas,
          ],
        } as const;
      } finally {
        attached.owner.dispose();
        h.canvas.getNodeMenuOptions = attached.node;
        h.canvas.getCanvasMenuOptions = attached.canvas;
        attached.owner.install();
      }
    }, attachments);
    const retaken = await nodes.evaluate(({ h, cube }) =>
      h.canvas.getNodeMenuOptions(cube).map((x) => x?.content),
    );
    // Some hosts provide their ordinary actions only while the actual menu is being built.
    const ordinary = await open(false);
    await page.keyboard.press('Escape');
    const included = (xs: readonly (string | undefined)[] | undefined, name: string) =>
      xs?.includes(name) ?? false;
    const outcome = {
      available: details.available,
      mixedCube: included(details.mixed?.cube, 'Unpack Subgraph'),
      mixedCanvas: included(details.mixed?.graph, 'Convert to Subgraph'),
      ordinary: ordinary.rows.includes('Convert to Subgraph'),
      nativeOrdinary:
        !!details.unfiltered?.length &&
        JSON.stringify(details.single?.ordinary) === JSON.stringify(details.unfiltered),
      mixedLibrary: included(details.mixed?.cube, 'Save Cube'),
      library: included(details.lone?.cube, 'Save Cube'),
      peerAfter: details.peerAfter,
      peerBefore: details.peerBefore,
      retiredCube: included(details.retired?.cube, 'Unpack Subgraph'),
      retiredCanvas: included(details.retired?.graph, 'Convert to Subgraph'),
      reappliedCube: included(details.reapplied?.cube, 'Unpack Subgraph'),
      reappliedCanvas: included(details.reapplied?.graph, 'Convert to Subgraph'),
      releasedCube: included(details.released?.cube, 'Unpack Subgraph'),
      releasedCanvas: included(details.released?.graph, 'Convert to Subgraph'),
      methods: details.same,
      retaken: included(retaken, 'Unpack Subgraph'),
    };
    await observeInstalledBehavior(info, { details, retaken, ordinary: ordinary.rows }, outcome);
    expect(
      outcome,
      'Removing the instance filters restores both original host methods and native structural actions, reacquiring protects the selected Cube',
    ).toEqual({
      available: true,
      mixedCube: false,
      mixedCanvas: false,
      ordinary: true,
      nativeOrdinary: true,
      mixedLibrary: false,
      library: true,
      peerAfter: true,
      peerBefore: true,
      retiredCube: true,
      retiredCanvas: true,
      reappliedCube: false,
      reappliedCanvas: false,
      releasedCube: true,
      releasedCanvas: true,
      methods: [true, true],
      retaken: false,
    });
  },
);

test(
  'an existing native conversion shortcut follows Cube, ordinary subgraph and released command ownership',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { attachments, nodes } = await selectionFixture(page);
    const bindings = (await attachments.evaluate((a) => a.binding())) as {
      key: string;
      ctrl?: boolean;
      shift?: boolean;
      alt?: boolean;
      meta?: boolean;
    }[];
    const b = bindings[0];
    const hotkey = b
      ? [
          b.ctrl ? 'Control' : null,
          b.shift ? 'Shift' : null,
          b.alt ? 'Alt' : null,
          b.meta ? 'Meta' : null,
          b.key,
        ]
          .filter(Boolean)
          .join('+')
      : null;
    const prepared = await nodes.evaluateHandle(({ h, cube, ordinary, select }) => {
      h.graph.convertToSubgraph(new Set([ordinary]));
      const sub = h.graph._nodes.find((n) => n !== cube)!;
      sub.title = 'Ordinary bound subgraph';
      const second = window.LiteGraph!.createNode('EmptyImage') as unknown as MenuNode;
      second.title = 'Released shortcut target';
      h.graph.add(second);
      return { h, cube, sub, second, select };
    });
    const read = () =>
      prepared.evaluate(({ h, cube, sub, second }) => ({
        releasedInside: h.graph._nodes.some((n) =>
          n.subgraph?._nodes.some((c) => c.id === second.id),
        ),
        cubeAtRoot: h.graph._nodes.includes(cube),
        ordinaryAtRoot: h.graph._nodes.includes(sub),
        cubeInside: h.graph._nodes.some((n) => n.subgraph?._nodes.some((c) => c.id === cube.id)),
        ordinaryInside: h.graph._nodes.some((n) => n.subgraph?._nodes.some((c) => c.id === sub.id)),
        tree: h.graph._nodes.map((n) => ({
          id: n.id,
          title: n.title,
          children: n.subgraph?._nodes.map((c) => [c.id, c.title]),
        })),
      }));
    await prepared.evaluate(({ cube, select }) => select([cube], cube));
    if (hotkey) await page.keyboard.press(hotkey);
    const protectedState = await read();
    await prepared.evaluate(({ sub, select }) => select([sub], sub));
    if (hotkey) await page.keyboard.press(hotkey);
    await expect
      .poll(async () => (await read()).ordinaryInside)
      .toBe(true)
      .catch(() => {});
    const ordinary = await read();
    const release = await attachments.evaluate((a) => {
      const lease = a.live.ComfyCubeCommandAdapter;
      if (!lease) return false;
      lease.owner.dispose();
      return a.command()?.function === lease.command;
    });
    await prepared.evaluate(({ second, select }) => select([second], second));
    if (hotkey) await page.keyboard.press(hotkey);
    await expect
      .poll(async () => (await read()).releasedInside)
      .toBe(true)
      .catch(() => {});
    const final = await read();
    const outcome = {
      bound: !!hotkey,
      protected: protectedState.cubeAtRoot && !protectedState.cubeInside,
      ordinary: !ordinary.ordinaryAtRoot && ordinary.ordinaryInside,
      released: release,
      native: final.releasedInside && final.cubeAtRoot,
    };
    await observeInstalledBehavior(info, { bindings, protectedState, ordinary, final }, outcome);
    expect(
      outcome,
      'The preexisting shortcut protects the Cube, wraps the ordinary subgraph and invokes the restored native conversion on a fresh operand after release',
    ).toEqual({ bound: true, protected: true, ordinary: true, released: true, native: true });
  },
);

test(
  'a native mixed-selection context menu protects Cubes and keeps its permitted pin action usable',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    const { nodes, open } = await selectionFixture(page);
    const mixed = await open(true);
    const pin = mixed.menu.getByText('Pin', { exact: true }).first();
    const canPin = await pin.isVisible();
    if (canPin) await pin.click();
    else await page.keyboard.press('Escape');
    const pinned = await nodes.evaluate(({ ordinary, cube }) => ({
      ordinary: !!ordinary.flags.pinned,
      cube: !!cube.flags.pinned,
    }));
    const single = await open(false);
    const outcome = {
      mixed: mixed.selection.selected.length,
      convert: mixed.rows.includes('Convert to Subgraph'),
      unpack: mixed.rows.includes('Unpack Subgraph'),
      library: mixed.rows.includes('Save Cube'),
      canPin,
      pinned: pinned.ordinary,
      ordinary: single.selection.selected.length,
      ordinaryConvert: single.rows.includes('Convert to Subgraph'),
      ordinaryLibrary: single.rows.includes('Save Cube'),
    };
    await observeInstalledBehavior(
      info,
      {
        mixed: mixed.rows,
        pinned,
        ordinary: single.rows,
        selection: [mixed.selection, single.selection],
      },
      outcome,
    );
    expect(
      outcome,
      'The mixed selection retains Pin, excludes single-node library and structural operations and returns ordinary conversion after deselection',
    ).toEqual({
      mixed: 2,
      convert: false,
      unpack: false,
      library: false,
      canPin: true,
      pinned: true,
      ordinary: 1,
      ordinaryConvert: true,
      ordinaryLibrary: false,
    });
  },
);
