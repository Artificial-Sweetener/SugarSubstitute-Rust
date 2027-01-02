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
/** Observe the real workflow's submitted prompts, native scheduling and retained scene slots. */
import type { APIRequestContext, Page, Request } from '@playwright/test';
import type { WorkflowResultStore } from '../../../frontend/comfyui/ui/execution/application/WorkflowResultStore.js';
import type { WorkflowSessionId } from '../../../frontend/comfyui/ui/execution/domain/ExecutionIdentity.js';
import { expect } from './LiveComfy.js';
import { importIntoBlank, waitForWorkflowRestore } from './NativeWorkflow.js';

export const sceneQueueRoute = '/sugarcubes/v2/executions/queue';
export type SceneGate = 'interrupt' | 'error' | 'hold';
interface Widget {
  name: string;
  value: unknown;
  linkedWidgets?: Widget[];
  callback?(value: unknown): void;
}
interface NativeNode {
  pos: number[];
  id: number;
  title: string;
  widgets: Widget[];
  inputs: { name: string; link: number | null }[];
  subgraph: { _nodes: NativeNode[] };
  connect(output: number, to: NativeNode, input: number): void;
}

export interface SceneHistory {
  prompt: [number, string, Record<string, { class_type: string; inputs: Record<string, unknown> }>];
  status: {
    status_str: string;
    completed: boolean;
    messages: [string, { timestamp: number; prompt_id: string; nodes?: string[] }][];
  };
  outputs: Record<
    string,
    { text?: string[]; images?: { filename: string; type: string; subfolder: string }[] }
  >;
}

/** Put independent Base-Cubes in the live graph. Each output observes a different scene field. */
export async function sceneWorkflow(
  page: Page,
  texts: string[],
  options: {
    gate?: SceneGate;
    /** Feed the first Cube's text into a native node that reports invalid expressions. */
    regex?: boolean;
    image?: boolean;
    seed?: number;
    negative?: number;
    order?: number[];
  } = {},
) {
  await waitForWorkflowRestore(page);
  await importIntoBlank(
    page,
    texts
      .map(
        (_, i) =>
          'use "Artificial-Sweetener/Base-Cubes/PromptStudio.cube" as ' +
          ['First', 'Second', 'Third'][i],
      )
      .join('\n'),
  );
  return page.evaluate(
    async ({ texts, options }) => {
      const { app } = await import('/scripts/app.js');
      const graph = (
        app as unknown as { graph: { _nodes: NativeNode[]; add(node: NativeNode): void } }
      ).graph;
      const cubes = [...graph._nodes];
      const add = (type: string, x: number, y: number) => {
        const node = window.LiteGraph!.createNode(type) as unknown as NativeNode;
        node.pos = [x, y];
        graph.add(node);
        return node;
      };
      const set = (node: NativeNode, name: string, value: string | number) => {
        const widget = node.widgets.find((w) => w.name === name);
        if (!widget) throw new Error('Missing ' + name + ' on ' + node.title);
        widget.value = value;
        widget.callback?.(value);
      };
      const link = (from: NativeNode, to: NativeNode, input: string) => {
        const slot = to.inputs.findIndex((port) => port.name === input);
        if (slot < 0) throw new Error('Missing ' + input + ' on ' + to.title);
        from.connect(0, to, slot);
        if (to.inputs[slot]?.link == null) throw new Error('Could not link ' + input);
      };
      const outputs: string[] = [];
      const image = options.image ? add('EmptyImage', 1020, 120) : null;
      if (image) {
        const target = add('PreviewImage', 1400, 120);
        image.connect(0, target, 0);
        outputs.push(String(target.id));
      }
      for (const [i, cube] of cubes.entries()) {
        // Moving a Cube changes the stack while LiteGraph retains its creation order.
        if (options.order) cube.pos = [50, 50 + 400 * options.order.indexOf(i)];
        const editor = cube.subgraph._nodes[0]!;
        if (i === options.negative) editor.title = 'Negative Prompt';
        set(editor, 'value', texts[i]!);
        if (image) {
          const length = add('StringLength', 650, 70 + i * 330);
          link(cube, length, 'string');
          link(length, image, i === 0 ? 'width' : 'height');
        } else {
          const target = add('PreviewAny', 1000, 30 + i * 330);
          if (options.regex && i === 0) {
            const regex = add('RegexReplace', 600, 30);
            set(regex, 'string', 'test');
            set(regex, 'replace', '');
            link(cube, regex, 'regex_pattern');
            regex.connect(0, target, 0);
          } else cube.connect(0, target, 0);
          outputs.push(String(target.id));
        }
      }
      if (options.seed !== undefined) {
        const noise = add('RandomNoise', 900, 900);
        const control =
          noise.widgets.find((w) => w.name === 'control_after_generate') ??
          noise.widgets
            .find((w) => w.name === 'noise_seed')
            ?.linkedWidgets?.find((w) => w.name === 'control_after_generate');
        if (!control) throw new Error('Missing seed mode');
        control.value = 'fixed';
        set(noise, 'noise_seed', options.seed);
      }
      if (options.gate) {
        const gate = add('SugarCompatibilityQueueHold', 1240, 900);
        set(gate, 'behavior', options.gate);
        link(cubes[0]!, gate, 'token');
      }
      return outputs;
    },
    { texts, options },
  );
}

/** Take the IDs generated by the actual client, including a request whose reply never arrives. */
export function submittedScenes(page: Page) {
  const ids: string[] = [];
  const observe = (request: Request) => {
    if (request.method() !== 'POST' || !new URL(request.url()).pathname.endsWith(sceneQueueRoute))
      return;
    const { queue } = request.postDataJSON() as { queue: { prompt_id: string } };
    ids.push(queue.prompt_id);
  };
  page.on('request', observe);
  return { ids, stop: () => page.off('request', observe) };
}

/** Read the worker's ordered completion records, including cached nodes and execution failures. */
export async function sceneHistory(request: APIRequestContext, ids: readonly string[]) {
  const members = new Set(ids);
  expect(members.size).toBe(ids.length);
  expect(ids.every((id) => typeof id === 'string' && id.length > 0)).toBe(true);
  let records: SceneHistory[] = [];
  await expect
    .poll(
      async () => {
        const history = await request.get('/api/history');
        const body = (await history.json()) as Record<string, SceneHistory>;
        records = Object.entries(body)
          .filter(([id]) => members.has(id))
          .map(([, entry]) => entry);
        return records.length;
      },
      { message: 'Every submitted scene reaches native history' },
    )
    .toBe(ids.length);
  expect(records.map((row) => row.prompt[1])).toEqual(ids);
  let previous = -Infinity;
  for (const row of records) {
    const messages = row.status.messages;
    const starts = messages.filter(([type]) => type === 'execution_start');
    const ends = messages.filter(([type]) =>
      ['execution_success', 'execution_error', 'execution_interrupted'].includes(type),
    );
    expect(starts.map(([, data]) => data.prompt_id)).toEqual([row.prompt[1]]);
    expect(ends.map(([, data]) => data.prompt_id)).toEqual([row.prompt[1]]);
    expect(starts[0]![1].timestamp).toBeGreaterThanOrEqual(previous);
    previous = ends[0]![1].timestamp;
  }
  return records;
}

/** Observe the session already serving the canvas. Forward the original call and leave the store untouched. */
export async function observeSceneResults(page: Page) {
  return page.evaluateHandle(async () => {
    const uri = '/extensions/SugarCubes/comfyui/ui/execution/application/WorkflowResultStore.js';
    const module: typeof import('../../../frontend/comfyui/ui/execution/application/WorkflowResultStore.js') =
      await import(uri);
    const prototype = module.WorkflowResultStore.prototype;
    const submit = prototype.submitted;
    let session: WorkflowSessionId | undefined, store: WorkflowResultStore | undefined;
    prototype.submitted = function (submission) {
      if (submission.scene) {
        session = submission.session.sessionId;
        store = this;
        prototype.submitted = submit;
      }
      submit.call(this, submission);
    };
    return () => {
      const snapshot = session ? store?.read(session) : null;
      return (
        snapshot?.scenes?.scenes.map((scene) => ({
          title: scene.title,
          // An upstream output can arrive before a later node fails or is interrupted.
          reason:
            scene.emptyReason === 'missing' && scene.outputs.length ? 'output' : scene.emptyReason,
          prompts: scene.outputs.map((output) => output.provenance.promptId),
          files: scene.outputs.flatMap((output) => output.items.map((item) => item.file.filename)),
        })) ?? []
      );
    };
  });
}
