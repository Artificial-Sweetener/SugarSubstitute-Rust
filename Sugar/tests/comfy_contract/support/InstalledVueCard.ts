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

import type { Page } from '@playwright/test';
import { OPERATION_HANG_GUARD_MS } from '../../frontend_core/support/HangGuard.js';
import { expect } from './LiveComfy.js';
import { waitForWorkflowRestore, setting, importIntoBlank } from './NativeWorkflow.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';
import type { UnknownRecord } from '../../../frontend/comfyui/ui/types/common.js';

interface Graph {
  _nodes: CardNode[];
  add(node: CardNode): void;
  id: string;
}
interface CardNode extends ComfyNode {
  id: string | number;
  title: string;
  type: string;
  pos: [number, number];
  subgraph: Graph;
  widgets: { name: string; value: unknown; options?: Record<string, unknown> }[];
  flags: Record<string, unknown>;
}
interface Host {
  graph: Graph;
  canvas: {
    graph: Graph;
    centerOnNode(n: CardNode): void;
    openSubgraph(g: Graph, fromNode: object): void;
  };
  loadGraphData(d: unknown): Promise<void>;
}
export interface ProjectionSetup {
  nested?: boolean;
  visibleNodeId?: string | number;
  applicationProviders?: boolean;
  advanced?: boolean;
  types?: [string, string];
}

/** Exercise the card consumer with the component and data that Comfy itself mounted.
 * Supply the real parent providers for downstream checks so a broken top-level acquisition
 * cannot mask an independent widget regression. The application-provider check selects the
 * actual top-level context and records the production renderer's acquisition separately.
 */
export async function mountedNativeCards(page: Page, setup: ProjectionSetup = {}) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  if (setup.nested)
    await importIntoBlank(
      page,
      'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as Swatch',
    );
  const guarded = { ...setup, guard: OPERATION_HANG_GUARD_MS };
  const cards = await page.evaluateHandle(async (setup) => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    const base = '/extensions/SugarCubes/comfyui/ui/surface/';
    const {
      ComfyVueNodeCardRenderer,
    }: typeof import('../../../frontend/comfyui/ui/surface/ComfyVueNodeCardRenderer.js') =
      await import(base + 'ComfyVueNodeCardRenderer.js');
    const {
      findNativeNodeVNode,
      findComfyVueAppContext,
    }: typeof import('../../../frontend/comfyui/ui/surface/ComfyVueTree.js') = await import(
      base + 'ComfyVueTree.js'
    );
    const {
      loadComfyVueRenderRuntime,
    }: typeof import('../../../frontend/comfyui/ui/surface/ComfyRuntimeModuleLoader.js') =
      await import(base + 'ComfyRuntimeModuleLoader.js');
    const {
      readNativeEditorCard,
    }: typeof import('../../../frontend/comfyui/ui/editor_actions/infrastructure/NativeEditorCardAdapter.js') =
      await import(base + '../editor_actions/infrastructure/NativeEditorCardAdapter.js');
    const {
      CubeSurfaceRendererLifecycle,
    }: typeof import('../../../frontend/comfyui/ui/surface/CubeSurfaceRendererLifecycle.js') =
      await import(base + 'CubeSurfaceRendererLifecycle.js');
    const next = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const settle = async () => {
      await next();
      await next();
    };
    let acquisition: string | null = null;
    let installed: Awaited<
      ReturnType<InstanceType<typeof CubeSurfaceRendererLifecycle>['getRenderer']>
    > | null = null;
    if (setup.applicationProviders) {
      const lifecycle = new CubeSurfaceRendererLifecycle({ document, logger: console });
      try {
        installed = await lifecycle.getRenderer();
        acquisition = 'available';
      } catch (e) {
        acquisition = String(e);
      }
    }
    const rendering = await loadComfyVueRenderRuntime(document);
    const appContext = findComfyVueAppContext(document.querySelector<HTMLElement>('#vue-app')!)!;
    if (!setup.nested && setup.visibleNodeId === undefined)
      await h.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
    const graph =
      setup.visibleNodeId !== undefined
        ? h.canvas.graph
        : setup.nested
          ? h.graph._nodes[0]!.subgraph
          : h.graph;
    if (setup.nested) h.canvas.openSubgraph(graph, h.graph._nodes[0]!);
    const results = [];
    for (let index = 0; index < 2; index++) {
      const node =
        index === 0 && setup.visibleNodeId !== undefined
          ? graph._nodes.find((node) => node.id === setup.visibleNodeId)!
          : setup.nested && index === 0
            ? graph._nodes[0]!
            : (window.LiteGraph!.createNode(
                setup.types?.[index] ?? (setup.nested ? 'EmptyImage' : 'EmptyLatentImage'),
              ) as unknown as CardNode);
      // An older host reads a widget's options once, as the node joins the graph.
      if (setup.advanced && index === 0) {
        const advanced = node.widgets.find((w) => w.name === 'height')!;
        // The host keeps the options object it gave the widget and shares it with its stored
        // state; an advanced field carries the flag there.
        Object.assign((advanced.options ??= {}), { advanced: true });
        Reflect.set(advanced, 'advanced', true);
      }
      if (!graph._nodes.includes(node)) {
        node.title = index === 0 ? 'First projected card' : 'Neighbor projected card';
        node.pos = [250 + 330 * index, 230];
        graph.add(node);
      }
      h.canvas.centerOnNode(node);
      let native: ReturnType<typeof findNativeNodeVNode> = null;
      // A busy host mounts the card late, so the wait is bounded by the hang guard, not by frames.
      const abandoned = performance.now() + setup.guard;
      while (!native && performance.now() < abandoned) {
        await next();
        const roots = [
          ...document.querySelectorAll<HTMLElement>('.lg-node[data-node-id="' + node.id + '"]'),
        ];
        const real = roots.find((r) => !r.closest('.sugarcubes-cube-face__native-card-mount'));
        if (real) native = findNativeNodeVNode(real);
      }
      if (!native) throw Error('The installed graph did not mount ' + node.type + ' ' + node.id);
      const instance = native.component as {
        props: { nodeData: UnknownRecord };
        parent: { provides: UnknownRecord };
      };
      const component = native.type as UnknownRecord;
      const context = setup.applicationProviders
        ? appContext
        : { ...appContext, provides: instance.parent.provides };
      const renderer =
        installed ??
        new ComfyVueNodeCardRenderer({
          component,
          appContext: context,
          openCubeMenu: () => undefined,
          runtime: { ...rendering, extractVueNodeData: () => instance.props.nodeData },
        });
      const target = document.createElement('div');
      target.className = 'sugarcubes-cube-face__native-card-mount sugarcubes-native-node-card';
      target.dataset.compatibilityProjection = String(index);
      Object.assign(target.style, {
        position: 'fixed',
        top: '80px',
        left: 25 + index * 435 + 'px',
        width: '360px',
        zIndex: '99',
      });
      document.body.append(target);
      const mount = () =>
        renderer.mount(target, node, { allowCollapse: true, presentationGeometry: true });
      let active = mount();
      await settle();
      const root = () => target.querySelector<HTMLElement>('.lg-node')!;
      results.push({
        target,
        node,
        graph,
        root,
        editor: () => readNativeEditorCard(root(), () => graph),
        refresh: async () => {
          active.refresh();
          await settle();
        },
        remount: async () => {
          active.unmount();
          active = mount();
          await settle();
        },
        settle,
        release: () => active.unmount(),
        acquisition,
      });
    }
    return results;
  }, guarded);
  await expect(page.locator('[data-compatibility-projection] .lg-node')).toHaveCount(2);
  return cards;
}
