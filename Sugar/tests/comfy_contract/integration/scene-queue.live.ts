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
/** Press ComfyUI's Run on a prompt with three scenes and follow each scene through its queue. */
import type { APIRequestContext, Page, Route } from '@playwright/test';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';
import { withHeldNativeQueue } from '../support/HeldNativeQueue.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import { expect, test } from '../support/LiveComfy.js';
import { command, waitForWorkflowRestore } from '../support/NativeWorkflow.js';

const SCENES = ['morning', 'noon', 'night'] as const;

interface SentScene {
  scene: string;
  promptId: string;
}

/** Act while ComfyUI is still waiting for its answer to the scene at this place of the press. */
interface HeldScene {
  place: number;
  during?(): Promise<void>;
  loseReply?: boolean;
}

/** Open a graph whose prompt names three scenes. It runs no model: its output is a tiny image. */
async function openSceneWorkflow(page: Page): Promise<void> {
  await waitForWorkflowRestore(page);
  await page.evaluate(async (scenes) => {
    const { app } = await import('/scripts/app.js');
    interface NativeNode {
      pos: number[];
      widgets: { name: string; value: unknown }[];
      connect(slot: number, target: NativeNode, targetSlot: number): void;
    }
    const host = app as unknown as {
      graph: { add(node: unknown): void };
      loadGraphData(data: unknown): Promise<void>;
    };
    await host.loadGraphData({ version: 0.4, nodes: [], links: [], groups: [], extra: {} });
    const add = (type: string, x: number, y: number): NativeNode => {
      const node = window.LiteGraph!.createNode(type) as unknown as NativeNode;
      node.pos = [x, y];
      host.graph.add(node);
      return node;
    };
    const prompt = add('PrimitiveStringMultiline', 100, 100);
    const text = prompt.widgets.find((widget) => widget.name === 'value');
    if (!text) throw new Error('PrimitiveStringMultiline has no value widget');
    text.value = ['a castle', ...scenes.map((scene) => `**${scene}\nin the ${scene}`)].join('\n\n');
    const image = add('EmptyImage', 600, 100);
    for (const widget of image.widgets)
      if (['width', 'height'].includes(widget.name)) widget.value = 16;
    image.connect(0, add('PreviewImage', 1000, 100), 0);
  }, SCENES);
}

/** Name the scene a prompt on its way to ComfyUI carries. */
function sceneOf(body: unknown): string {
  const nodes = isRecord(body) && isRecord(body.prompt) ? Object.values(body.prompt) : [];
  const text = nodes
    .filter((node) => isRecord(node) && node.class_type === 'PrimitiveStringMultiline')
    .map((node) => (isRecord(node) && isRecord(node.inputs) ? String(node.inputs.value) : ''))
    .join('\n');
  return SCENES.filter((scene) => text.includes(`in the ${scene}`)).join('+') || 'none';
}

/** Make one press and list the scenes it sent, in the order sent. */
async function press(
  page: Page,
  start: () => Promise<void>,
  held?: HeldScene,
): Promise<SentScene[]> {
  const sent: SentScene[] = [];
  let place = 0;
  const follow = async (route: Route): Promise<void> => {
    if (route.request().method() !== 'POST') return await route.fallback();
    const body: unknown = route.request().postDataJSON();
    const scene = sceneOf(body);
    const hold = held && place++ === held.place ? held : undefined;
    await hold?.during?.();
    const response = await route.fetch();
    const receipt: unknown = await response.json();
    sent.push({ scene, promptId: isRecord(receipt) ? String(receipt.prompt_id) : '' });
    if (hold?.loseReply) {
      if (
        !isRecord(receipt) ||
        !isRecord(body) ||
        !body.prompt_id ||
        body.prompt_id !== receipt.prompt_id
      )
        throw new Error('ComfyUI did not queue the native scene under its requested ID');
      await route.abort('failed');
    } else await route.fulfill({ response });
  };
  await page.route('**/api/prompt', follow);
  try {
    // ComfyUI settles a press once it is through with it, so no scene can follow it.
    await start();
    return sent;
  } finally {
    await page.unroute('**/api/prompt', follow);
  }
}

/** Read the scenes ComfyUI still holds in its queue, in the order it will run them. */
async function waitingScenes(request: APIRequestContext): Promise<string[]> {
  const queue: unknown = await (await request.get('/api/queue')).json();
  const rows = isRecord(queue) && Array.isArray(queue.queue_pending) ? queue.queue_pending : [];
  return (rows as [number, string, unknown][])
    .sort(([first], [second]) => first - second)
    .map(([, , prompt]) => sceneOf({ prompt }));
}

/** Wait until ComfyUI finished every scene and return them in the order it started them. */
async function scenesAsRun(request: APIRequestContext, sent: SentScene[]): Promise<string[]> {
  const started = async ({ scene, promptId }: SentScene) => {
    const history: unknown = await (await request.get('/api/history/' + promptId)).json();
    const entry = isRecord(history) ? history[promptId] : null;
    const status = isRecord(entry) && isRecord(entry.status) ? entry.status : {};
    const messages = (Array.isArray(status.messages) ? status.messages : []) as [string, unknown][];
    const start = messages.find(([kind]) => kind === 'execution_start')?.[1];
    return {
      scene,
      succeeded: status.status_str === 'success',
      time: isRecord(start) ? Number(start.timestamp) : NaN,
    };
  };
  await expect
    .poll(async () => (await Promise.all(sent.map(started))).every((run) => run.succeeded), {
      message: 'ComfyUI finishes every scene it accepted',
    })
    .toBe(true);
  return (await Promise.all(sent.map(started)))
    .sort((first, second) => first.time - second.time)
    .map((run) => run.scene);
}

test('scenes sent to the front of the queue run in the order they are written', async ({
  loaded: page,
  request,
}, info) => {
  await openSceneWorkflow(page);
  const toFront = async () => await command(page, 'Comfy.QueuePromptFront');
  const idle = await press(page, toFront);
  const ran = await scenesAsRun(request, idle);
  const waiting = await withHeldNativeQueue(request, async (_running, submit) => {
    await submit('Already waiting');
    await press(page, toFront);
    return await waitingScenes(request);
  });
  const outcome = { ran, waiting };
  await observeInstalledBehavior(info, outcome, outcome);
  expect(outcome).toEqual({ ran: [...SCENES], waiting: [...SCENES, 'none'] });
});

test('every scene of a press runs when another workflow opens while they are being sent', async ({
  loaded: page,
  request,
}, info) => {
  await openSceneWorkflow(page);
  const sent = await press(page, async () => await command(page, 'Comfy.QueuePrompt'), {
    place: 1,
    during: async () => await command(page, 'Comfy.NewBlankWorkflow'),
  });
  const outcome = {
    ran: await scenesAsRun(request, sent),
    openNodes: await page.evaluate(async () => {
      const { app } = await import('/scripts/app.js');
      return (app as unknown as { graph: { nodes: unknown[] } }).graph.nodes.length;
    }),
  };
  await observeInstalledBehavior(info, outcome, outcome);
  expect(outcome).toEqual({ ran: [...SCENES], openNodes: 0 });
});

test('clearing the queue while scenes are being sent leaves nothing of that press waiting', async ({
  loaded: page,
  request,
}, info) => {
  await openSceneWorkflow(page);
  const outcome = await withHeldNativeQueue(request, async () => {
    const cleared = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/queue' &&
        response.request().postDataJSON()?.clear === true,
    );
    const twice = async () =>
      await page.evaluate(async () => {
        const { app } = await import('/scripts/app.js');
        const host = app as unknown as { queuePrompt(at: number, batches: number): unknown };
        await host.queuePrompt(0, 2);
      });
    const sent = await press(page, twice, {
      place: 1,
      // The command waits for the scene held here, so it is started and not awaited.
      during: async () =>
        await page.evaluate(async () => {
          const { app } = await import('/scripts/app.js');
          const host = app as unknown as {
            extensionManager: { command: { execute(id: string): Promise<void> } };
          };
          void host.extensionManager.command.execute('Comfy.ClearPendingTasks');
        }),
    });
    await cleared;
    return { sent: sent.map(({ scene }) => scene), waiting: await waitingScenes(request) };
  });
  await observeInstalledBehavior(info, outcome, outcome);
  expect(outcome).toEqual({ sent: SCENES.slice(0, 2), waiting: [] });
});

test('a lost native scene reply keeps each original job in order', async ({
  loaded: page,
  request,
}, info) => {
  await openSceneWorkflow(page);
  const { sent, waiting } = await withHeldNativeQueue(request, async (_running, submit) => {
    await submit('Already waiting');
    const sent = await press(page, async () => await command(page, 'Comfy.QueuePromptFront'), {
      place: 0,
      loseReply: true,
    });
    return { sent, waiting: await waitingScenes(request) };
  });
  const ids = sent.map(({ promptId }) => promptId);
  const ran = await scenesAsRun(request, sent);
  const outcome = { ran, waiting, distinct: new Set(ids).size };
  await observeInstalledBehavior(info, { ids, waiting, ran }, outcome);
  expect(outcome).toEqual({
    ran: [...SCENES],
    waiting: [...SCENES, 'none'],
    distinct: SCENES.length,
  });
});
