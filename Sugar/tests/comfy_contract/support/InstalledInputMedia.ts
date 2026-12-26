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

import type { APIRequestContext, Page } from '@playwright/test';
import { expect } from './LiveComfy.js';
import { setting, waitForWorkflowRestore } from './NativeWorkflow.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

export interface Loader extends ComfyNode {
  id: number;
  pos: [number, number];
  imgs: HTMLImageElement[];
  animatedImages: HTMLImageElement[];
  size: [number, number];
  setSize(s: [number, number]): void;
  widgets: { name: string; value: unknown; type: string; callback?(value: unknown): void }[];
}
export interface Host {
  graph: { _nodes: Loader[]; add(n: Loader): void; remove(n: Loader): void; serialize(): unknown };
  canvas: { centerOnNode(n: Loader): void };
  loadGraphData(data: unknown): Promise<void>;
}
export const media = [
  [
    'compat-native-red.png',
    'image/png',
    'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVR4nGO4IyAJQQxwFgBB0gYfIIibRQAAAABJRU5ErkJggg==',
  ],
  [
    'compat-native-blue.png',
    'image/png',
    'iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAIAAAASFvFNAAAAEElEQVR4nGPgi7oKQQxwFgBFtgdvVNYbugAAAABJRU5ErkJggg==',
  ],
  [
    'compat-native-moving.gif',
    'image/gif',
    'R0lGODlhAwACAIEAANIQGgAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQACgAAACwAAAAAAwACAAAIBgABCBwYEAAh+QQBCgABACwAAAAAAwACAIEOWtUAAAAAAAAAAAAIBgABCBwYEAA7',
  ],
] as const;
/** Store the scenario's images in the host's input folder and return the names Comfy gave them. */
export async function uploadMedia(request: APIRequestContext, animated = false): Promise<string[]> {
  const names: string[] = [];
  for (const [name, mimeType, base64] of animated ? [media[0], media[2]] : media.slice(0, 2)) {
    const response = await request.post('/api/upload/image', {
      multipart: {
        image: { name, mimeType, buffer: Buffer.from(base64, 'base64') },
        overwrite: 'true',
      },
    });
    await expect(response).toBeOK();
    names.push(((await response.json()) as { name: string }).name);
  }
  return names;
}

/** Tell the open page about input files stored after it loaded, as Comfy's Refresh command does. */
export async function refreshInputChoices(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const { app } = await import('/scripts/app.js');
    await (app as unknown as { refreshComboInNodes(): Promise<void> }).refreshComboInNodes();
  });
}

export async function loadMedia(page: Page, request: APIRequestContext, animated = false) {
  await waitForWorkflowRestore(page);
  await setting(page, 'Comfy.VueNodes.Enabled', true);
  const names = await uploadMedia(request, animated);
  const ids = await page.evaluate(async (names) => {
    const { app } = await import('/scripts/app.js');
    const h = app as unknown as Host;
    await h.loadGraphData({
      version: 0.4,
      nodes: [],
      links: [],
      groups: [],
      extra: {},
      last_node_id: 0,
      last_link_id: 0,
    });
    for (const [i, file] of names.entries()) {
      const n = window.LiteGraph!.createNode('LoadImage') as unknown as Loader;
      n.pos = [230 + 330 * i, 200];
      h.graph.add(n);
      const w = n.widgets.find((w) => w.name === 'image')!;
      w.value = file;
      w.callback?.(file);
      if (!i) h.canvas.centerOnNode(n);
    }
    await h.loadGraphData(JSON.parse(JSON.stringify(h.graph.serialize())));
    return h.graph._nodes.map((n) => n.id);
  }, names);
  for (const id of ids)
    await expect
      .poll(() =>
        page
          .locator('.lg-node[data-node-id="' + id + '"] img')
          .first()
          .evaluate((img: HTMLImageElement) => img.naturalWidth)
          .catch(() => 0),
      )
      .toBe(3);
  return ids;
}
