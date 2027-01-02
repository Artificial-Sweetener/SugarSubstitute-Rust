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
/** Run plain ComfyUI nodes in one workflow with Cubes and compare the run with ComfyUI's own. */
import type { Page, Response } from '@playwright/test';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { expect, test } from '../support/LiveComfy.js';
import { command, importIntoBlank, waitForWorkflowRestore } from '../support/NativeWorkflow.js';

const QUEUE_PATH = '/sugarcubes/v2/executions/queue';
const BASE = 'use "Artificial-Sweetener/Base-Cubes/';

type Prompt = Record<string, { class_type: string; inputs: Record<string, unknown> }>;

interface NativeNode {
  id: unknown;
  type: string;
  mode: number;
  pos: number[];
  inputs: { name: string }[];
  outputs: unknown[];
  subgraph?: {
    _nodes: NativeNode[];
    outputs: { connect(slot: unknown, node: NativeNode): unknown }[];
    add(node: unknown): void;
  };
  widgets?: { name: string; value: unknown }[];
  connect(slot: number, target: NativeNode, targetSlot: number): unknown;
}

/** One press of Queue: what ComfyUI built, what the server ran, and its answer. */
interface Press {
  readonly status: number;
  readonly built: Prompt;
  readonly ran: Prompt;
  readonly id: string;
}

/** Press Queue and read the one Cube run it sends. */
async function press(page: Page): Promise<Press> {
  const answered = page.waitForResponse(
    (response: Response) =>
      response.request().method() === 'POST' &&
      new URL(response.url()).pathname.endsWith(QUEUE_PATH),
  );
  await command(page, 'Comfy.QueuePrompt');
  const response = await answered;
  const { prompt } = response.request().postDataJSON() as { prompt: Prompt };
  const reply = (await response.json()) as { execution_prompt: Prompt; prompt_id: string };
  return {
    status: response.status(),
    built: prompt,
    ran: reply.execution_prompt,
    id: reply.prompt_id,
  };
}

/** Describe what every node of a prompt runs with, naming a linked node by its class. */
function runs(prompt: Prompt): string[] {
  const source = (value: unknown) =>
    Array.isArray(value) && typeof value[0] === 'string' && prompt[value[0]]
      ? `${prompt[value[0]]!.class_type}.${String(value[1])}`
      : JSON.stringify(value);
  return Object.values(prompt)
    .filter((node) => !node.class_type.startsWith('SugarCubes.'))
    .map(
      (node) =>
        `${node.class_type}(${Object.entries(node.inputs)
          .map(([name, value]) => `${name}=${source(value)}`)
          .sort()
          .join(', ')})`,
    )
    .sort();
}

test(
  'plain nodes in a workflow with Cubes run exactly as ComfyUI built them',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    await waitForWorkflowRestore(page);
    await importIntoBlank(page, `${BASE}NestedSwatch.cube" as Swatch\n${BASE}Invert.cube" as Turn`);
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      const graph = app.graph as unknown as {
        _nodes: NativeNode[];
        add(node: unknown): void;
        convertToSubgraph(items: Set<NativeNode>): unknown;
      };
      const [swatch, turn] = graph._nodes.filter((node) => node.subgraph);
      if (!swatch || !turn) throw new Error('The two Cubes were not placed.');
      // The Cube shares this field with other nodes, and nothing is linked to it.
      swatch.widgets!.find((widget) => widget.name.includes('width'))!.value = 48;
      let place = 0;
      const add = (type: string, values: Record<string, unknown> = {}): NativeNode => {
        const node = window.LiteGraph!.createNode(type) as unknown as NativeNode;
        node.pos = [400 * (place % 6), 900 + 300 * Math.floor(place++ / 6)];
        graph.add(node);
        for (const widget of node.widgets ?? [])
          if (widget.name in values) widget.value = values[widget.name];
        return node;
      };
      const join = (from: NativeNode, to: NativeNode, name?: string) => {
        const slot = name ? to.inputs.findIndex((input) => input.name === name) : 0;
        if (!from.connect(0, to, slot)) throw new Error(`${from.type} did not reach ${to.type}.`);
      };
      const plain = (color: number) => add('EmptyImage', { width: 16, height: 16, color });
      const show = (from: NativeNode) => join(from, add('PreviewImage'), 'images');
      // Page-only nodes: two notes, and a primitive that hands its value to a field.
      add('Note');
      add('MarkdownNote');
      const wide = plain(1);
      const width = add('PrimitiveNode');
      join(width, wide, 'width');
      width.widgets![0]!.value = 24;
      // Inside the second Cube, a reroute hands the picture to the Cube's output.
      const [invert] = turn.subgraph!._nodes;
      const inside = window.LiteGraph!.createNode('Reroute') as unknown as NativeNode;
      turn.subgraph!.add(inside);
      join(invert!, inside);
      if (!turn.subgraph!.outputs[0]!.connect(inside.outputs[0], inside))
        throw new Error('The reroute did not reach the output of the Cube.');
      // A plain picture reaches a Cube through a reroute.
      const route = add('Reroute');
      join(wide, route);
      join(route, turn);
      show(turn);
      // A Cube's picture reaches a preview through a bypassed node and a reroute.
      const passed = add('ImageInvert');
      join(swatch, passed, 'image');
      passed.mode = 4;
      const second = add('Reroute');
      join(passed, second);
      show(second);
      // A muted node leaves the optional input it fed open.
      const mask = add('SolidMask', { width: 16, height: 16 });
      const composite = add('ImageCompositeMasked');
      join(plain(2), composite, 'destination');
      join(plain(3), composite, 'source');
      join(mask, composite, 'mask');
      mask.mode = 2;
      show(composite);
      // A node whose inputs grow feeds a plain subgraph.
      const batch = add('BatchImagesNode');
      join(plain(4), batch, batch.inputs.find((input) => input.name.includes('image0'))!.name);
      const turned = add('ImageInvert');
      join(batch, turned, 'image');
      show(turned);
      graph.convertToSubgraph(new Set([turned]));
    });
    const { status, built, ran, id } = await press(page);
    const expected = runs(built);
    const observed = runs(ran);
    const finished = async (): Promise<unknown> => {
      const history = (await (await request.get(`/api/history/${id}`)).json()) as Record<
        string,
        { status?: { status_str?: string } }
      >;
      return history[id]?.status?.status_str;
    };
    expect(status).toBe(200);
    await expect.poll(finished, { message: 'the run finishes' }).toBe('success');
    await observeInstalledBehavior(info, { expected, observed }, { observed });
    expect(observed).toEqual(expected);
  },
);

test(
  'ComfyUI itself explains why a run with Cubes was refused',
  { tag: '@browser' },
  async ({ loaded: page }, info) => {
    await waitForWorkflowRestore(page);
    const overlay = page.getByTestId('error-overlay');
    const refuse = async (): Promise<string> => {
      await page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const graph = app.graph as unknown as { add(node: unknown): void };
        graph.add(window.LiteGraph!.createNode('PreviewImage'));
      });
      await command(page, 'Comfy.QueuePrompt');
      await expect(overlay).toBeVisible();
      return await overlay.innerText();
    };
    await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      app.graph.clear();
    });
    const plain = await refuse();
    await importIntoBlank(page, `${BASE}NestedSwatch.cube" as Swatch`);
    await expect(overlay).toBeHidden();
    const withCube = await refuse();
    // Comfy can add a heading to both overlays. Keep both texts and compare the diagnostic body across hosts.
    const diagnostic = (text: string) => text.replace(/^Error\r?\n/, '');
    await observeInstalledBehavior(
      info,
      { plain, withCube },
      { plain: diagnostic(plain), withCube: diagnostic(withCube) },
    );
    expect(plain).toContain('Preview Image is missing a required input: images');
    expect(withCube).toBe(plain);
  },
);
