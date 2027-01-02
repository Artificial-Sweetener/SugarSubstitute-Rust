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
/** Compare the authored fields with actual native jobs, completions and per-scene canvas results. */
import type { Page } from '@playwright/test';
import { expect, test } from '../support/LiveComfy.js';
import { command } from '../support/NativeWorkflow.js';
import { withHeldNativeQueue } from '../support/HeldNativeQueue.js';
import { observeInstalledBehavior } from '../support/InstalledObservation.js';
import {
  observeSceneResults,
  sceneHistory,
  sceneQueueRoute,
  sceneWorkflow,
  submittedScenes,
} from '../support/SceneWorkflow.js';
import type { ComfyWildcardFiles } from '../../../frontend/comfyui/ui/wildcards/infrastructure/ComfyWildcardFiles.js';

const colors = ['amber', 'onyx', 'scarlet', 'indigo', 'charcoal', 'gold', 'teal', 'jade'];
async function wildcard(page: Page, file: string, words: readonly string[] | null) {
  await page.evaluate(
    async ({ file, words }) => {
      const path =
        '/extensions/SugarCubes/comfyui/ui/wildcards/infrastructure/ComfyWildcardFiles.js';
      const module: { ComfyWildcardFiles: typeof ComfyWildcardFiles } = await import(path);
      const { api } = await import('/scripts/api.js');
      const files = new module.ComfyWildcardFiles((url, init) => api.fetchApi(url, init));
      if (words) await files.create(file, words.join('\n') + '\n');
      else await files.delete(file);
    },
    { file, words },
  );
}

test('two scenes in a single Cube and twelve across three Cubes preserve every field, seed and wildcard', async ({
  loaded: page,
  request,
}, info) => {
  const file = 'scenecubes' + String(Date.now()) + '/color.txt';
  await wildcard(page, file, colors);
  const runFields: string[][][] = [],
    seeds: unknown[][] = [];
  try {
    const pick = '{' + file.slice(0, -4) + '}';
    for (const count of [2, 12]) {
      const titles = Array.from({ length: count }, (_, i) => 'Frame' + String(i + 1));
      const master = [
        'shared',
        'second line',
        ...titles.map((title) => '**' + title + '\n' + title + ' ' + pick),
      ].join('\n');
      const sparse = [
        'omit ' + pick,
        '**Frame12\nrain',
        '**Frame1\nfog',
        '**Frame1\nignored',
        '**Unmatched\nunused',
      ].join('\n');
      const reversed = [
        'background',
        ...[...titles].reverse().map((title) => '**' + title + '\n' + pick + ' ' + title),
      ].join('\n');
      const outputs = await sceneWorkflow(
        page,
        count === 2 ? [master] : [sparse, reversed, master],
        { seed: 4751, ...(count === 12 ? { negative: 0, order: [0, 2, 1] } : {}) },
      );
      const sent = submittedScenes(page);
      try {
        await command(page, 'Comfy.QueuePrompt');
        expect(sent.ids).toHaveLength(count);
        const jobs = await sceneHistory(request, sent.ids);
        const fields = jobs.map((job) => outputs.map((id) => job.outputs[id]?.text?.[0] ?? ''));
        const values = jobs.map(
          (job) =>
            Object.values(job.prompt[2]).find((n) => n.class_type === 'RandomNoise')?.inputs
              .noise_seed,
        );
        runFields.push(fields);
        seeds.push(values);
        expect(jobs.every((job) => job.status.completed)).toBe(true);
        expect(new Set(values)).toEqual(new Set([4751]));
        const color = fields[0]![count === 2 ? 0 : 2]!.split(' ').at(-1);
        expect(colors).toContain(color);
        expect(fields).toEqual(
          titles.map((title, i) => {
            const positive = 'shared\nsecond line\n\n' + title + ' ' + color;
            return count === 2
              ? [positive]
              : [
                  'omit ' + color + (i === 0 ? '\n\nfog' : i === 11 ? '\n\nrain' : ''),
                  'background\n\n' + color + ' ' + title,
                  positive,
                ];
          }),
        );
      } finally {
        sent.stop();
      }
    }
  } finally {
    await wildcard(page, file, null);
  }
  await observeInstalledBehavior(
    info,
    { runFields, seeds },
    {
      counts: runFields.map((r) => r.length),
      fields: runFields.map((r) => r[0]?.length),
      uniqueSeeds: seeds.map((values) => new Set(values).size),
    },
  );
});

test('a lost first Cube receipt keeps the entire scene group ahead of waiting jobs across a workflow switch', async ({
  loaded: page,
  request,
}, info) => {
  const titles = ['Morning', 'Noon', 'Dusk', 'Night'];
  const script = (prefix: string) =>
    titles.map((name) => '**' + name + '\n' + prefix + name).join('\n');
  const outputs = await sceneWorkflow(page, [script('left '), script('right ')]);
  const sent = submittedScenes(page);
  const order = await withHeldNativeQueue(request, async (_running, submit) => {
    const prior = await submit('already waiting');
    // Lose only the reply. ComfyUI has already accepted this exact request.
    await page.route(
      '**' + sceneQueueRoute,
      async (route) => {
        const answer = await route.fetch();
        expect(answer.ok()).toBe(true);
        await command(page, 'Comfy.NewBlankWorkflow');
        await route.abort('failed');
      },
      { times: 1 },
    );
    await command(page, 'Comfy.QueuePromptFront');
    sent.stop();
    expect(sent.ids).toHaveLength(4);
    const queue = (await (await request.get('/api/queue')).json()) as {
      queue_pending: [number, string][];
    };
    const rows = queue.queue_pending.sort(([a], [b]) => a - b);
    expect(rows.map((row) => row[1])).toEqual([...sent.ids, prior]);
    return rows.map((row) => row[0]);
  });
  const jobs = await sceneHistory(request, sent.ids);
  const texts = jobs.map((row) => outputs.map((id) => row.outputs[id]?.text?.[0]));
  expect(texts).toEqual(titles.map((title) => ['left ' + title, 'right ' + title]));
  await observeInstalledBehavior(
    info,
    { order, texts, ids: sent.ids },
    { texts, distinct: new Set(sent.ids).size },
  );
});

test('two Cubes retain one image per scene when adjacent scenes reuse a cached output', async ({
  loaded: page,
  request,
}, info) => {
  const sizes = [
    [33, 55],
    [44, 66],
    [44, 66],
    [55, 77],
  ];
  const script = (axis: number) =>
    sizes.map((size, i) => '**Shot' + String(i + 1) + '\n' + 'x'.repeat(size[axis]!)).join('\n');
  const [target] = await sceneWorkflow(page, [script(0), script(1)], { image: true });
  const slots = await observeSceneResults(page);
  const sent = submittedScenes(page);
  await command(page, 'Comfy.QueuePrompt');
  sent.stop();
  expect(sent.ids).toHaveLength(sizes.length);
  const jobs = await sceneHistory(request, sent.ids);
  const files = jobs.map((job) => job.outputs[target!]?.images?.[0]);
  const dimensions = await Promise.all(
    files.map(async (file) => {
      if (!file) throw new Error('A scene finished without an image');
      const image = await request.get('/api/view', {
        params: { filename: file.filename, type: file.type, subfolder: file.subfolder },
      });
      await expect(image).toBeOK();
      const bytes = await image.body();
      expect(bytes.toString('ascii', 1, 4)).toBe('PNG');
      return [bytes.readUInt32BE(16), bytes.readUInt32BE(20)];
    }),
  );
  const cached = jobs[2]!.status.messages.some(
    ([type, data]) => type === 'execution_cached' && data.nodes?.includes(target!),
  );
  await expect
    .poll(() => slots.evaluate((read) => read()), {
      message: 'Both identical pictures retain their own prompt identity',
    })
    .toEqual(
      files.map((file, i) => ({
        title: 'Shot' + String(i + 1),
        reason: 'output',
        prompts: ['prompt:' + sent.ids[i]],
        files: [file!.filename],
      })),
    );
  await observeInstalledBehavior(
    info,
    { files, dimensions, slots: await slots.evaluate((read) => read()) },
    { dimensions, cached, distinct: new Set(sent.ids).size },
  );
  expect(dimensions).toEqual(sizes);
  expect(cached).toBe(true);
  expect(files[1]).toEqual(files[2]);
});

test(
  'a hundred scenes stay interactive and produce a hundred ordered two-Cube jobs',
  { tag: '@browser' },
  async ({ loaded: page, request }, info) => {
    const titles = Array.from({ length: 100 }, (_, i) => 'Shot' + String(i + 1));
    const file = 'scenescale' + String(Date.now()) + '/color.txt';
    const marker = '{' + file.slice(0, -4) + '}';
    const field = (prefix: string, names: string[]) =>
      [
        prefix,
        'common line',
        ...names.map((name) => '**' + name + '\n' + name + ' ' + marker),
      ].join('\n');
    await page.evaluate(() => window.SugarCubes.setSubstituteFrame(true));
    await wildcard(page, file, colors);
    try {
      const outputs = await sceneWorkflow(
        page,
        [field('first', titles), field('second', [...titles].reverse())],
        { seed: 4751 },
      );
      // Measure the press on an editable workflow. Slot registration and the initial graph
      // paint are still running after the host's import promise resolves.
      const editors = page.locator('.sc-cube-prompt-editor .cm-content');
      await expect(editors.filter({ hasText: 'first' }).first()).toBeVisible();
      await expect(editors.filter({ hasText: 'second' }).first()).toBeVisible();
      const generate = page.getByRole('button', { name: 'Generate', exact: true });
      const cancel = page.getByRole('button', { name: 'Cancel generation', exact: true });
      await expect(generate).toBeEnabled();
      await expect(cancel).toBeDisabled();
      const times = await generate.evaluateHandle(async (button, route) => {
        await document.fonts.ready;
        await new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        );
        const cancel = button.parentElement!.querySelector<HTMLButtonElement>(
          '[aria-label="Cancel generation"]',
        )!;
        let start = 0,
          feedback = 0,
          frames = 0,
          previous = 0,
          longestFrameMs = 0,
          done = false;
        const tasks: { start: number; duration: number }[] = [];
        const observer = new PerformanceObserver((entries) => {
          for (const entry of entries.getEntries())
            tasks.push({ start: entry.startTime, duration: entry.duration });
        });
        const observesTasks = PerformanceObserver.supportedEntryTypes.includes('longtask');
        if (observesTasks) observer.observe({ type: 'longtask' });
        performance.setResourceTimingBufferSize(5000);
        const paint = () => {
          frames++;
          const now = performance.now();
          longestFrameMs = Math.max(longestFrameMs, now - (previous || start));
          previous = now;
          if (!feedback && !cancel.disabled && cancel.getClientRects().length)
            feedback = performance.now();
          if (!done) requestAnimationFrame(paint);
        };
        button.addEventListener(
          'click',
          () => {
            start = performance.now();
            requestAnimationFrame(paint);
          },
          { capture: true, once: true },
        );
        return () => {
          done = true;
          observer.disconnect();
          const jobs = (
            performance.getEntriesByType('resource') as PerformanceResourceTiming[]
          ).filter((entry) => entry.startTime >= start && entry.name.endsWith(route));
          const end = jobs.at(-1)?.responseEnd ?? 0;
          return {
            frames,
            feedbackMs: feedback - start,
            firstRequestMs: (jobs[0]?.startTime ?? 0) - start,
            allReceiptsMs: end - start,
            receipts: jobs.length,
            longestFrameMs,
            longTasks: observesTasks
              ? tasks
                  .filter((task) => task.start >= start && task.start < end)
                  .map((task) => [task.start - start, task.duration])
              : null,
          };
        };
      }, sceneQueueRoute);
      const sent = submittedScenes(page);
      const last = page.waitForResponse(
        (response) => response.url().endsWith(sceneQueueRoute) && sent.ids.length === titles.length,
        { timeout: info.timeout },
      );
      await generate.click();
      const response = await last;
      expect(response.ok()).toBe(true);
      await response.finished();
      // Firefox can finish the network response before publishing its resource timing.
      await page.waitForFunction(
        ({ url, count }) => performance.getEntriesByName(url, 'resource').length >= count,
        { url: response.url(), count: titles.length },
      );
      const timings = await times.evaluate((read) => read());
      const history = await sceneHistory(request, sent.ids);
      sent.stop();
      const fields = history.map((job) => outputs.map((id) => job.outputs[id]?.text?.[0] ?? ''));
      const color = fields[0]![0]!.split(' ').at(-1);
      const outcome = {
        jobs: sent.ids.length,
        successful: history.filter((row) => row.status.completed).length,
        distinct: new Set(sent.ids).size,
        interactive:
          timings.frames > 1 &&
          timings.feedbackMs > 0 &&
          timings.feedbackMs < timings.allReceiptsMs,
      };
      await observeInstalledBehavior(info, { timings, ids: sent.ids, fields }, outcome);
      expect(outcome).toEqual({ jobs: 100, successful: 100, distinct: 100, interactive: true });
      expect(timings.receipts).toBe(100);
      expect(colors).toContain(color);
      expect(fields).toEqual(
        titles.map((title) =>
          ['first', 'second'].map((prefix) => prefix + '\ncommon line\n\n' + title + ' ' + color),
        ),
      );
    } finally {
      await wildcard(page, file, null);
    }
  },
);
