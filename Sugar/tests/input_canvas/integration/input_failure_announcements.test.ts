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
/** @jest-environment jsdom */
/** Verify which failures of input loaders reach the person, and which only their card states. */
import { randomUUID } from 'node:crypto';
import { jest } from '@jest/globals';
import { createCanvasInputs } from '../../../frontend/comfyui/ui/input_canvas/infrastructure/CanvasInputComposition.js';
import { MemoryBudgetRegistry } from '../../../frontend/comfyui/ui/core/memory/MemoryBudgetRegistry.js';
import { withInputBinding } from '../../../frontend/comfyui/ui/input_canvas/infrastructure/InputBindingMetadata.js';
import type { ComfyNode } from '../../../frontend/comfyui/ui/types/graph.js';

beforeAll(() =>
  Object.defineProperty(crypto, 'randomUUID', { configurable: true, value: randomUUID }),
);

type Answer = () => Promise<{ readonly ok: boolean }>;

/** Open a saved workflow whose image loader has a picked file, with ComfyUI answering as told. */
async function openSavedPicture(answer: Answer) {
  const page = globalThis as unknown as { fetch?: unknown };
  const original = page.fetch;
  const asked: string[] = [];
  page.fetch = (path: string) => {
    asked.push(path);
    return answer();
  };
  const report = jest.fn(),
    diagnose = jest.fn();
  const inputs = createCanvasInputs({
    document,
    host: () => null,
    canvases: { editable: () => false, provisions: () => false },
    workflowHost: () => null,
    workflowPeers: () => [],
    commitWorkflow: () => {},
    workflowLoaded: async () => {},
    amendWorkflow: (_graph, write) => write(),
    accent: () => '#ff2f92',
    subscribeAccent: () => () => {},
    notice: () => {},
    legacyHost: () => null,
    graph: () => null,
    report,
    diagnose,
    logger: { warn: () => {} },
    memory: new MemoryBudgetRegistry(),
  });
  try {
    inputs.define({
      LoadImage: {
        input: { required: { image: [['other.png'], { image_upload: true }] } },
        output: ['IMAGE', 'MASK'],
      },
    });
    const node: ComfyNode = {
      id: 7,
      type: 'LoadImage',
      widgets: [{ name: 'image', value: 'picked.png' }],
      properties: withInputBinding({}, 'image', {
        version: 2,
        field: 'image',
        files: ['picked.png'],
        entries: [{ id: 'one', label: 'Image 1', source: { kind: 'file', file: 'picked.png' } }],
        selected: 'one',
      }),
    };
    const binding = inputs.bindings.get(node, inputs.loaders.read('LoadImage')!);
    await binding.initialize();
    return { error: binding.error, asked, report, diagnose };
  } finally {
    inputs.masonry.dispose();
    page.fetch = original;
  }
}

test('a saved workflow whose picture is gone opens quietly, and its loader states why', async () => {
  const { error, asked, report, diagnose } = await openSavedPicture(async () => ({ ok: false }));
  expect(asked).toEqual(['/api/view?filename=picked.png&subfolder=&type=input']);
  expect(error).toBe('The selected input source file is unavailable.');
  expect(report).not.toHaveBeenCalled();
  expect(diagnose).toHaveBeenCalledWith(new Error(error!));
});

test('a saved workflow opened while ComfyUI is away has its picture once ComfyUI answers', async () => {
  let away = true;
  const { error, asked, report, diagnose } = await openSavedPicture(async () => {
    if (!away) return { ok: true };
    away = false;
    throw new TypeError('Failed to fetch');
  });
  expect(error).toBeNull();
  expect(asked).toHaveLength(2);
  expect(report).not.toHaveBeenCalled();
  expect(diagnose).not.toHaveBeenCalled();
});
