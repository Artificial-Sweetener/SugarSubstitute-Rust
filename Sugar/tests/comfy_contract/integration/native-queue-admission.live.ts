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

/** Compare the installed SugarCubes queue adapter with Comfy's own priority, validation and replacement records. */
import { open, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { APIRequestContext } from '@playwright/test';
import UPNG from 'upng-js';
import { test, expect } from '../support/LiveComfy.js';
import { withHeldNativeQueue } from '../support/HeldNativeQueue.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';

interface GraphNode {
  class_type: string;
  inputs: Record<string, unknown>;
}
interface Workflow {
  definitions: {
    subgraphs: [
      {
        extra: {
          sugarcubes_document: {
            implementation: {
              nodes: Record<string, GraphNode> & { color: GraphNode };
              definitions: Record<string, unknown>;
              inputs: { 'input.width': { targets: [string, string][] } };
            };
          };
        };
      },
    ];
  };
}
interface Receipt {
  accepted: boolean;
  prompt_id: string;
  number: number | null;
  node_errors: Record<string, unknown>;
  error: { type?: string } | null;
  execution_prompt: Record<string, GraphNode>;
}
type Row = [number, string, Record<string, GraphNode>, Record<string, unknown>, ...unknown[]];
async function workflow(): Promise<Workflow> {
  return JSON.parse(
    await readFile(new URL('../support/solid-image-workflow.json', import.meta.url), 'utf8'),
  ) as Workflow;
}
async function queue(
  request: APIRequestContext,
  document: Workflow,
  options: Record<string, unknown> = {},
) {
  const response = await request.post('/api/sugarcubes/v2/executions/queue', {
    data: {
      schema_version: 1,
      workflow: document,
      proximity_connections: [],
      queue: { atomic: true, ...options },
      extra_data: { extra_pnginfo: { workflow: document } },
    },
  });
  return { status: response.status(), body: await response.text() };
}
async function jobs(request: APIRequestContext) {
  const response = await request.get('/api/queue');
  await expect(response).toBeOK();
  return (await response.json()) as { queue_running: Row[]; queue_pending: Row[] };
}
test('direct Cube priority places front and explicit submissions at the correct native queue positions', async ({
  loaded: page,
}, info) => {
  const request = page.request;
  const document = await workflow();
  await withHeldNativeQueue(request, async (running, submit) => {
    const first = await submit('Priority A'),
      second = await submit('Priority B');
    const initial = await jobs(request),
      nativeSecond = initial.queue_pending.find((row) => row[1] === second)![0];
    const accept = async (options: Record<string, unknown>) => {
      const response = await queue(request, document, options);
      expect(
        response.status,
        'queue-front-priority: the real Cube queue accepts its requested priority',
      ).toBe(200);
      return JSON.parse(response.body) as Receipt;
    };
    const front = await accept({ front: true });
    const explicit = await accept({ number: -9987, front: true });
    const last = await submit('Priority C');
    const actual = await jobs(request);
    const labels = new Map([
      [explicit.prompt_id, 'explicit'],
      [front.prompt_id, 'front'],
      [first, 'first'],
      [second, 'second'],
      [last, 'last'],
    ]);
    const owned = actual.queue_pending
      .filter((row) => labels.has(row[1]))
      .sort((a, b) => a[0] - b[0]);
    const output = {
      position: owned.map((row) => labels.get(row[1])),
      frontOffset: front.number! + nativeSecond,
      explicit: explicit.number,
      lastOffset: owned.find((row) => row[1] === last)![0] - nativeSecond,
      running: actual.queue_running.some((row) => row[1] === running),
    };
    await observeInstalledBehavior(
      info,
      {
        nativeSecond,
        front: front.number,
        explicit: explicit.number,
        queued: owned.map((row) => row.slice(0, 2)),
        running,
      },
      output,
    );
    expect(
      output,
      'queue-front-priority: front negates the next ordinary number, explicit priority wins without advancing the counter, and the held job is untouched',
    ).toEqual({
      position: ['explicit', 'front', 'first', 'second', 'last'],
      frontOffset: -1,
      explicit: -9987,
      lastOffset: 2,
      running: true,
    });
    expect(
      owned.find((row) => row[1] === front.prompt_id)?.[0],
      'queue-front-priority: native queue stores the exact front number SugarCubes returned',
    ).toBe(front.number);
  });
});

test('a rejected Cube reports the exact native node and input without enqueueing any work', async ({
  loaded: page,
}, info) => {
  const request = page.request;
  const document = await workflow();
  document.definitions.subgraphs[0].extra.sugarcubes_document.implementation.nodes.color.inputs.height =
    -8;
  await withHeldNativeQueue(request, async (running, submit) => {
    const neighbor = await submit('Validation witness'),
      before = await jobs(request);
    const response = await queue(request, document);
    const receipt = JSON.parse(response.body) as Receipt;
    const after = await jobs(request);
    const identity = (queue: { queue_running: Row[]; queue_pending: Row[] }) =>
      [queue.queue_running, queue.queue_pending].map((rows) => rows.map((r) => [r[0], r[1]]));
    const error = receipt.node_errors?.['solid-1:color'];
    await observeInstalledBehavior(
      info,
      { status: response.status, receipt, before: identity(before), after: identity(after) },
      {
        status: response.status,
        accepted: receipt.accepted,
        reason: receipt.error?.type,
        located: !!error,
        preserved: JSON.stringify(identity(before)) === JSON.stringify(identity(after)),
      },
    );
    expect(
      [response.status, receipt.accepted, receipt.number, receipt.error?.type],
      'native-validation: Comfy rejects the Cube output before assigning it a queue position',
    ).toEqual([400, false, null, 'prompt_outputs_failed_validation']);
    expect(
      error,
      'native-validation: the failure locates the exact Cube instance, native node, exposed field and rejected value',
    ).toMatchObject({
      class_type: 'EmptyImage',
      dependent_outputs: ['__sugarcubes_cube_output__:1:0'],
      errors: [
        {
          type: 'value_smaller_than_min',
          extra_info: { input_name: 'height', received_value: -8 },
        },
      ],
    });
    expect(
      identity(after),
      'native-validation: rejection keeps the complete native running and waiting identities and priorities unchanged',
    ).toEqual(identity(before));
    expect(
      after.queue_running.some((row) => row[1] === running) &&
        after.queue_pending.some((row) => row[1] === neighbor),
      'native-validation: both independent jobs remain in their original states',
    ).toBe(true);
  });
});

test('the registered native replacement rewrites the executed Cube prompt and preserves its source workflow', async ({
  loaded: page,
}, info) => {
  const request = page.request;
  await expect(await request.post('/api/sugar-test-host/replacements/legacy-image')).toBeOK();
  const document = await workflow(),
    implementation = document.definitions.subgraphs[0].extra.sugarcubes_document.implementation;
  const retired = 'SugarCompatibilityRetiredImage',
    source = implementation.nodes.color;
  source.class_type = retired;
  source.inputs.legacy_width = 48;
  delete source.inputs.width;
  implementation.inputs['input.width'].targets = [['color', 'legacy_width']];
  implementation.definitions[retired] = {
    input: {
      required: { legacy_width: ['INT'], height: ['INT'], batch_size: ['INT'], color: ['INT'] },
    },
    output: ['IMAGE'],
    output_name: ['IMAGE'],
  };
  const output = process.env.SUGAR_COMPAT_OUTPUT;
  const log = output ? join(output, 'comfy.log') : undefined;
  const start = log ? (await stat(log)).size : 0;
  const reply = await queue(request, document);
  let diagnosis = reply.body.slice(0, 260);
  if (reply.status >= 500 && log) {
    const file = await open(log, 'r');
    try {
      const buffer = Buffer.alloc((await file.stat()).size - start);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, start);
      const traceback = buffer.toString('utf8', 0, bytesRead);
      await info.attach('native-replacement-traceback', {
        contentType: 'text/plain',
        body: traceback,
      });
      const frames = traceback
        .split(/\r?\n/)
        .filter(
          (line) =>
            line.includes('comfy_execution_port.py') ||
            line.includes('node_replace_manager.py') ||
            /^\w+(?:Error|Exception):/.test(line),
        );
      if (frames.length)
        diagnosis = frames
          .map((line) => line.trim().replace(/.*[/\\]([^/\\]+\.py")/, '$1'))
          .join('\n');
    } finally {
      await file.close();
    }
  }
  await info.attach('native-replacement-response', { contentType: 'text/plain', body: reply.body });
  expect(
    reply.status,
    'native-replacement: installed Comfy applies its registered retired image replacement before validating and queueing the Cube. Response: ' +
      diagnosis,
  ).toBe(200);
  const receipt = JSON.parse(reply.body) as Receipt,
    id = receipt.prompt_id;
  expect(
    receipt.execution_prompt['solid-1:color'],
    'native-replacement: the returned execution prompt names EmptyImage with its renamed width',
  ).toMatchObject({ class_type: 'EmptyImage', inputs: { width: 48, height: 16 } });
  const history = async () => {
    const response = await request.get('/api/history/' + id);
    return (
      (await response.json()) as Record<
        string,
        {
          prompt: Row;
          outputs: Record<
            string,
            { images: { filename: string; type: string; subfolder: string }[] }
          >;
        }
      >
    )[id];
  };
  await expect
    .poll(history, {
      message: 'native-replacement: Comfy actually executes the replaced image in the accepted job',
    })
    .toBeTruthy();
  const record = await history();
  if (!record) throw new Error('native-replacement: the accepted job vanished from native history');
  const nativeNode = record.prompt[2]['solid-1:color'],
    images = Object.values(record.outputs).flatMap((o) => o.images ?? []);
  if (!nativeNode)
    throw new Error('native-replacement: history lost the replaced image node solid-1:color');
  const nativeSource = (record.prompt[3].extra_pnginfo as { workflow?: Workflow } | undefined)
    ?.workflow;
  const dimensions = await Promise.all(
    images.map(async (image) => {
      const response = await request.get('/api/view', {
        params: {
          filename: image.filename,
          type: image.type,
          subfolder: image.subfolder ?? '',
        },
      });
      await expect(response).toBeOK();
      const png = UPNG.decode(Uint8Array.from(await response.body()).buffer);
      return [png.width, png.height];
    }),
  );
  await observeInstalledBehavior(
    info,
    { nativeNode, dimensions, nativeSource },
    {
      executed: nativeNode.class_type,
      dimensions,
      sourcePreserved: JSON.stringify(nativeSource) === JSON.stringify(document),
    },
  );
  expect(
    nativeNode,
    'native-replacement: the actual history entry records the replacement class and inputs',
  ).toEqual(receipt.execution_prompt['solid-1:color']);
  expect(
    dimensions,
    'native-replacement: the executed replacement produces the requested image dimensions',
  ).toEqual([[48, 16]]);
  expect(
    nativeSource,
    'native-replacement: retained workflow metadata keeps the historical class, original field and links intact',
  ).toEqual(document);
});
