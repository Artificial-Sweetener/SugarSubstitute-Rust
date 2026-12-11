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
/** Observe native progress and binary previews delivered to the installed generation queue. */
import { test, expect } from '../support/LiveComfy.js';
import type {
  ComfyQueueApi,
  ComfyQueueJobSource,
} from '../../../frontend/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';

import { observeInstalledQueueProgress } from '../support/InstalledQueueProgress.js';

test(
  'the generation queue shows the running node percentage and the pixels of its native preview',
  { tag: '@browser' },
  async ({ loaded: page }) => {
    const installed = await observeInstalledQueueProgress(page);
    const observer = await page.evaluateHandle(async ({ live, errors }) => {
      const module = '/extensions/SugarCubes/comfyui/ui/surface/frame/queue/ComfyQueueJobSource.js';
      const { ComfyQueueJobSource: Source }: { ComfyQueueJobSource: typeof ComfyQueueJobSource } =
        await import(module);
      const client = '/scripts/api.js';
      const { api }: { api: ComfyQueueApi & { clientId: string } } = await import(client);
      if (!api.clientId)
        throw new Error('The installed browser needs its assigned queue client ID');
      const report = (error: unknown) => errors.push(String(error));
      const progress = new Set<string>();
      const source = new Source(api, report, live, (id) => (id === '1' ? 'Preview fixture' : null));
      const thumbnails = new Map<string, Promise<number[]>>();
      const unsubscribe = source.subscribe(({ progress: frame }) => {
        if (frame.node)
          progress.add(JSON.stringify([frame.node, frame.nodePercent, frame.percent]));
        if (!frame.previewUrl || thumbnails.has(frame.previewUrl)) return;
        const pixels = fetch(frame.previewUrl)
          .then(async (response) => {
            const bitmap = await createImageBitmap(await response.blob());
            try {
              const canvas = document.createElement('canvas');
              canvas.width = bitmap.width;
              canvas.height = bitmap.height;
              const context = canvas.getContext('2d');
              if (!context) throw new Error('Missing preview pixel reader');
              context.drawImage(bitmap, 0, 0);
              return [
                bitmap.width,
                bitmap.height,
                ...context.getImageData(0, 0, bitmap.width, bitmap.height).data,
              ];
            } finally {
              bitmap.close();
            }
          })
          .catch((error: unknown) => {
            errors.push(String(error));
            return [];
          });
        thumbnails.set(frame.previewUrl, pixels);
      });
      const close = () => {
        unsubscribe();
      };
      try {
        const response = await api.fetchApi('/prompt', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            client_id: api.clientId,
            prompt: {
              '1': {
                class_type: 'SugarCompatibilityProgressSample',
                inputs: { sample_id: crypto.randomUUID() },
              },
            },
          }),
        });
        if (!response.ok) throw new Error(await response.text());
        const { prompt_id: id }: { prompt_id: string } = await response.json();
        return {
          async read() {
            return {
              progress: Array.from(progress, (entry) => JSON.parse(entry) as unknown),
              thumbnails: await Promise.all(thumbnails.values()),
              job: source.snapshot.jobs.find((job) => job.id === id)?.status ?? null,
              cleared: source.snapshot.progress.previewUrl === null,
              errors: [...errors],
            };
          },
          close,
        };
      } catch (error) {
        close();
        throw error;
      }
    }, installed);
    try {
      await expect
        .poll(() => observer.evaluate((s) => s.read()))
        .toMatchObject({
          progress: expect.arrayContaining([['Preview fixture', 50, null]]),
          thumbnails: [[2, 1, 17, 85, 204, 255, 17, 85, 204, 255]],
          job: 'completed',
          cleared: true,
          errors: [],
        });
    } finally {
      try {
        await test.info().attach('measured-host-state', {
          contentType: 'application/json',
          body: JSON.stringify(await observer.evaluate((s) => s.read())),
        });
      } finally {
        await observer.evaluate((s) => s.close());
        await observer.dispose();
        await installed.evaluate((s) => s.close());
        await installed.dispose();
      }
    }
  },
);
