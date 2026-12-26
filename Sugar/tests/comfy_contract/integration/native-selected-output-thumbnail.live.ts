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

import { test, expect } from '../support/LiveComfy.js';
import { waitForWorkflowRestore, importIntoBlank } from '../support/NativeWorkflow.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
interface N extends ComfyNode {
  id: string | number;
  title: string;
  subgraph: G;
  imageIndex: number;
  connect(slot: number, to: N, input: number): unknown;
}
interface G {
  _nodes: N[];
  add(n: N): void;
  id: string;
}
interface H {
  graph: G;
  canvas: {
    graph: G;
    openSubgraph(g: G, fromNode: object): void;
    setGraph(g: G): void;
    selectItems(n: N[]): void;
    deselectAll(): void;
    selected_nodes: Record<string, N>;
  };
  graphToPrompt(): Promise<{
    output: Record<string, { class_type: string; inputs: Record<string, unknown> }>;
    workflow: unknown;
  }>;
}
test(
  'selecting nested native output thumbnails returns that instance’s finished image and clears on deselection',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    await waitForWorkflowRestore(page);
    const script = 'use "Artificial-Sweetener/Base-Cubes/Compatibility.cube" as ';
    await importIntoBlank(page, script + 'West\n' + script + 'East');
    const scene = await page.evaluateHandle(async () => {
      const { app } = await import('/scripts/app.js'),
        h = app as unknown as H;
      const cubes = h.graph._nodes.filter((n) => n.subgraph);
      const previews = cubes.map((cube, i) => {
        const inner = cube.subgraph,
          source = inner._nodes.find((n) => n.type === 'EmptyImage')!;
        for (const w of source.widgets ?? []) {
          if (w.name === 'color') w.value = i ? 0x2244dd : 0xdb3322;
          if (w.name === 'width' || w.name === 'height') w.value = 32;
        }
        const n = window.LiteGraph!.createNode('PreviewImage') as unknown as N;
        n.id = 603;
        n.title = i ? 'East plate' : 'West plate';
        inner.add(n);
        source.connect(0, n, 0);
        return n;
      });
      const paths = previews.map((n, i) => String(cubes[i]!.id) + ':' + n.id);
      return { h, cubes, previews, paths, compiled: await h.graphToPrompt() };
    });
    const compiled = await scene.evaluate((s) => ({ paths: s.paths, ...s.compiled }));
    const queued = await request.post('/api/prompt', {
      data: {
        client_id: 'nested-thumbnail-proof',
        prompt: compiled.output,
        extra_data: { extra_pnginfo: { workflow: compiled.workflow } },
      },
    });
    await expect(queued).toBeOK();
    const { prompt_id: id } = (await queued.json()) as { prompt_id: string };
    const finished = async () => {
      const res = await request.get('/api/history/' + id);
      const data = (await res.json()) as Record<string, { outputs: Record<string, unknown> }>;
      return data[id]?.outputs;
    };
    // The native job has no bound of its own; the test's hang guard ends a run that never finishes.
    await expect(async () => {
      expect(await finished()).toBeDefined();
    }).toPass();
    const outputs = (await finished())!;
    const seen = await scene.evaluate(async (s, outputs) => {
      const base = '/extensions/SugarCubes/comfyui/ui/';
      const {
        ComfyOutputThumbnailSource,
      }: typeof import('../../../frontend/comfyui/ui/model_library/ComfyOutputThumbnailSource.js') =
        await import(base + 'model_library/ComfyOutputThumbnailSource.js');
      const {
        decodeComfyMedia,
      }: typeof import('../../../frontend/comfyui/ui/execution/infrastructure/ComfyMediaDecoder.js') =
        await import(base + 'execution/infrastructure/ComfyMediaDecoder.js');
      const {
        WorkflowResultStore,
      }: typeof import('../../../frontend/comfyui/ui/execution/application/WorkflowResultStore.js') =
        await import(base + 'execution/application/WorkflowResultStore.js');
      const {
        workflowSessionId,
        outputSourceId,
      }: typeof import('../../../frontend/comfyui/ui/execution/domain/ExecutionIdentity.js') =
        await import(base + 'execution/domain/ExecutionIdentity.js');
      const store = new WorkflowResultStore(),
        session = {
          sessionId: workflowSessionId(s.h.graph.id),
          title: 'Nested outputs',
          path: '',
          generation: 0,
        };
      store.synchronize([session]);
      for (const [path, media] of Object.entries(outputs)) {
        const decoded = decodeComfyMedia(media);
        if (decoded)
          store.restore(
            session,
            {
              id: outputSourceId(path),
              executionPath: path,
              label: path,
              breadcrumb: [],
              order: 0,
            },
            decoded.payload,
            path,
          );
      }
      const source = new ComfyOutputThumbnailSource(
        s.h,
        document,
        (path) =>
          store.read(session.sessionId)?.outputs.find((o) => o.source.executionPath === path) ??
          null,
      );
      const items = [];
      for (const [i, n] of s.previews.entries()) {
        s.h.canvas.setGraph(s.h.graph);
        s.h.canvas.openSubgraph(s.cubes[i]!.subgraph, s.cubes[i]!);
        n.imageIndex = 0;
        s.h.canvas.selectItems([n]);
        window.dispatchEvent(
          new CustomEvent('compatibility-active-thumbnail', {
            detail: { canvas: s.h.canvas, other: s.previews[1 - i] },
          }),
        );
        const picked = source.activeChoice();
        let rgb = null,
          file = null;
        if (picked) {
          const f = await source.image(picked.id, new AbortController().signal);
          file = f.name;
          const b = await createImageBitmap(f);
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 1;
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(b, 0, 0, 1, 1);
          rgb = Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3));
          b.close();
        }
        items.push({
          selected: Object.values(s.h.canvas.selected_nodes ?? {}).map((n) => n.id),
          local: n.id,
          expected: s.paths[i],
          actual: picked?.sourceKey,
          label: picked?.sourceLabel,
          rgb,
          file,
        });
      }
      s.h.canvas.deselectAll();
      return {
        items,
        choices: source.choices(),
        cleared: source.activeChoice() === null,
        outputs: Object.keys(outputs),
      };
    }, outputs);
    const got = {
      choices: seen.items.map((i) => ({ own: i.expected === i.actual, rgb: i.rgb })),
      cleared: seen.cleared,
    };
    await observeInstalledBehavior(info, { ...seen, prompt: id }, got);
    expect(got).toEqual({
      choices: [
        { own: true, rgb: [219, 51, 34] },
        { own: true, rgb: [34, 68, 221] },
      ],
      cleared: true,
    });
  },
);
