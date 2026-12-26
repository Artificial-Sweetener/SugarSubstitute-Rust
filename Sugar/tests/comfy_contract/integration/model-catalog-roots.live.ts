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
/** Check catalog resolution and model identification against real native folder roots and tensor headers. */
import type { APIRequestContext } from '@playwright/test';
import { test, expect } from '../support/LiveComfy.js';
import { waitForWorkflowRestore } from '../support/NativeWorkflow.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

async function checkpoints(request: APIRequestContext) {
  const response = await request.get('/api/sugarcubes/v1/models', {
    params: { kind: 'checkpoints' },
  });
  await expect(response).toBeOK();
  const body: unknown = await response.json();
  if (!isRecord(body) || !Array.isArray(body.models))
    throw new Error('SugarCubes returned no model catalog.');
  return body.models.filter(isRecord);
}

test('the installed Diffusers fallback identifies the SD1.5 tensor layout in the library', async ({
  request,
}, info) => {
  const read = async () =>
    (await checkpoints(request)).find((row) => row.value === 'diffusers-only.safetensors')
      ?.architecture;
  try {
    await expect
      .poll(read, {
        message:
          'A Diffusers UNet with 320 input channels, 768 context channels and six attention blocks is identified as SD1.5.',
      })
      .toEqual({ base: 'SD1.5', comfyClass: 'SD15', source: 'comfy_tensor_shapes' });
  } finally {
    await info.attach('measured-host-state', {
      contentType: 'application/json',
      body: JSON.stringify({ architecture: (await read()) ?? null }),
    });
  }
});

test('checkpoint choices with matching basenames retain their native root and exact value across workflow reopen', async ({
  loaded: page,
  request,
}, info) => {
  await waitForWorkflowRestore(page);
  const paths = ['active/same-name.safetensors', 'secondary/same-name.safetensors'];
  const rows = (await checkpoints(request))
    .filter((row) => paths.includes(String(row.relativePath)))
    .sort((a, b) => String(a.relativePath).localeCompare(String(b.relativePath)));
  expect(
    rows.map((row) => row.relativePath),
    'P6: the catalog enumerates the active and extra native roots',
  ).toEqual(paths);
  expect(
    new Set(rows.map((row) => row.rootId)).size,
    'P6: the two native roots retain their distinct identities',
  ).toBe(2);
  expect(
    Number(rows[1]!.sizeBytes) - Number(rows[0]!.sizeBytes),
    'P6: folder_paths resolves the independent checkpoint contents',
  ).toBe(16);
  const schema = await request.get('/api/object_info/CheckpointLoaderSimple');
  await expect(schema).toBeOK();
  const native = JSON.stringify(await schema.json());
  const values = rows.map((row) => String(row.value));
  for (const value of values)
    expect(native, 'P6: native checkpoint loader offers the exact catalog value').toContain(
      JSON.stringify(value),
    );
  const result = await page.evaluate(async (values) => {
    const { app } = await import('/scripts/app.js');
    interface Node {
      id: number;
      widgets: { name: string; value: unknown }[];
    }
    const host = app as unknown as {
      loadGraphData(data: unknown): Promise<void>;
      graph: { serialize(): unknown; getNodeById(id: number): Node; add(node: Node): void };
    };
    const lg = window.LiteGraph as unknown as { createNode(type: string): Node };
    const ids = values.map((value) => {
      const node = lg.createNode('CheckpointLoaderSimple');
      host.graph.add(node);
      const widget = node.widgets.find((w) => w.name === 'ckpt_name');
      if (!widget) throw new Error('Native checkpoint loader has no ckpt_name widget.');
      widget.value = value;
      return node.id;
    });
    await host.loadGraphData(host.graph.serialize());
    return ids.map(
      (id) => host.graph.getNodeById(id)?.widgets.find((w) => w.name === 'ckpt_name')?.value,
    );
  }, values);
  await info.attach('measured-host-state', {
    contentType: 'application/json',
    body: JSON.stringify({ paths, values, reopened: result }),
  });
  expect(
    result,
    'P6: reopening the native workflow preserves both distinct selected checkpoint paths',
  ).toEqual(values);
});
