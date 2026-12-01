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

/** Inspect exported named values on a native workflow with both persistent and preview-only widgets. */
import { test, expect } from '../support/LiveComfy.js';
import { loadWorkflow, waitForWorkflowRestore } from '../support/NativeWorkflow.js';

test('the portable workflow keeps native image settings and excludes transient preview text and mode', async ({
  loaded: page,
}, info) => {
  await waitForWorkflowRestore(page);
  await loadWorkflow(page);
  const observed = await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    const module = '/extensions/SugarCubes/comfyui/ui/graph/WorkflowPayloadBuilder.js';
    const {
      enrichWorkflowPayload,
    }: typeof import('../../../frontend/comfyui/ui/graph/WorkflowPayloadBuilder.js') = await import(
      module
    );
    const graph =
      app.graph as unknown as import('../../../frontend/comfyui/ui/types/graph.js').ComfyGraph & {
        add(node: unknown): void;
        serialize(): unknown;
      };
    const preview = window.LiteGraph?.createNode('PreviewAny') as unknown as {
      id: number;
      widgets: {
        name: string;
        value: unknown;
        serialize?: boolean;
        options?: { serialize?: boolean };
      }[];
    };
    graph.add(preview);
    const text = preview.widgets.find((w) => w.name === 'preview_text'),
      mode = preview.widgets.find((w) => w.name === 'preview_mode');
    if (!text || !mode)
      throw new Error(
        'S66: the installed PreviewAny no longer exposes its transient display controls.',
      );
    text.value = 'Transient preview only';
    mode.value = true;
    const saved = enrichWorkflowPayload(graph.serialize(), graph);
    const values = (id: number, type: string) => {
      const node = saved.nodes?.find((node) => String(node.id) === String(id));
      if (!node || node.type !== type)
        throw new Error('S66: missing serialized ' + type + ' node ' + String(id));
      return node.sugarcubes_widget_values ?? {};
    };
    return {
      image: values(1, 'EmptyImage'),
      preview: values(preview.id, 'PreviewAny'),
      widgets: [text, mode].map((w) => ({
        name: w.name,
        value: w.value,
        serialize: w.serialize,
        option: w.options?.serialize,
      })),
    };
  });
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify(observed),
  });
  expect(
    observed.widgets.map((w) => w.value),
    'S66: both transient native controls have meaningful live values',
  ).toEqual(['Transient preview only', true]);
  expect(
    observed.image,
    'S66: neighboring portable image settings retain their names and values',
  ).toEqual({ width: 32, height: 16, batch_size: 1, color: 16711680 });
  expect(observed.preview, 'S66: portable snapshots omit both preview-only widgets').toEqual({});
});
