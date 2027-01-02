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
/** Prove mask-loader recognition, stable order and channel encoding independently of a native editor. */
import { jest } from '@jest/globals';
import {
  recognizeInputLoaders,
  type InputLoaderDefinition,
} from '../../../frontend/comfyui/ui/input_canvas/domain/InputLoader.js';
import { inputWorkflowProjection } from '../../../frontend/comfyui/ui/input_canvas/infrastructure/InputWorkflowProjection.js';
import {
  MASK_BINDING_KEY,
  IMAGE_BINDING_KEY,
  moveInputEntry,
  type InputBinding,
} from '../../../frontend/comfyui/ui/input_canvas/domain/InputBinding.js';
import {
  interpretMaskSource,
  maskSourceImage,
} from '../../../frontend/comfyui/ui/input_canvas/domain/MaskSourcePixels.js';
import {
  encodeCanvasRaster,
  decodeCanvasRaster,
} from '../../../integrations/shared/CanvasRasterEncoding.js';
import { ComfyInputLoaders } from '../../../frontend/comfyui/ui/input_canvas/infrastructure/ComfyInputLoaders.js';
import { readInputBinding } from '../../../frontend/comfyui/ui/input_canvas/infrastructure/InputBindingMetadata.js';
const definition: InputLoaderDefinition = {
  classType: 'CustomMaskLoader',
  outputs: ['MASK'],
  fields: [{ name: 'file', upload: true, folder: 'input', ordered: false }],
  channel: 'channel',
};

test('recognizes one source field and distinguishes ordered loaders from downstream mask consumers', () => {
  expect(recognizeInputLoaders(definition)).toMatchObject([
    { kind: 'mask', field: 'file', ordered: false },
  ]);
  expect(
    recognizeInputLoaders({ ...definition, fields: [{ ...definition.fields[0]!, ordered: true }] }),
  ).toMatchObject([{ kind: 'mask', ordered: true }]);
  expect(recognizeInputLoaders({ ...definition, fields: [] })).toEqual([]);
  expect(recognizeInputLoaders({ ...definition, outputs: ['IMAGE', 'MASK'] })).toMatchObject([
    { kind: 'image', field: 'file' },
  ]);
  expect(
    recognizeInputLoaders({ ...definition, fields: [...definition.fields, ...definition.fields] }),
  ).toEqual([]);
  expect(
    recognizeInputLoaders({
      ...definition,
      fields: [{ ...definition.fields[0]!, folder: 'output' }],
    }),
  ).toEqual([]);
  expect(
    recognizeInputLoaders({ ...definition, classType: 'SimpleSyrup.LoadMaskBatch', fields: [] }),
  ).toMatchObject([{ kind: 'mask', field: 'image', ordered: true, channel: 'channel' }]);
});

test('decodes explicit batch metadata without guessing from class names', () => {
  const catalog = new ComfyInputLoaders();
  catalog.define({
    Other: {
      input: {
        required: {
          image: [['a'], { image_upload: true, allow_batch: true }],
          channel: [['red', 'alpha']],
        },
      },
      output: ['MASK'],
    },
  });
  expect(catalog.read('Other')).toMatchObject({ ordered: true, field: 'image' });
});

test('takes only a choice of files for an image source, as ComfyUI does', () => {
  const catalog = new ComfyInputLoaders();
  const outputs = ['IMAGE', 'MASK'];
  catalog.define({
    // ComfyUI's Painter keeps its own drawing in an uploading text field.
    Painter: {
      input: {
        required: {
          mask: ['STRING', { widgetType: 'PAINTER', image_upload: true, socketless: true }],
          bg_color: ['COLOR', { default: '#000000' }],
        },
        optional: { image: ['IMAGE', {}] },
      },
      output: outputs,
    },
    Listed: {
      input: { required: { image: [['a.png'], { image_upload: true }] } },
      output: outputs,
    },
    Named: {
      input: { required: { image: ['COMBO', { image_upload: true, options: ['a.png'] }] } },
      output: outputs,
    },
  });
  expect(catalog.all('Painter')).toEqual([]);
  expect(catalog.read('Listed')).toMatchObject({ kind: 'image', field: 'image' });
  expect(catalog.read('Named')).toMatchObject({ kind: 'image', field: 'image' });
});

test('keeps region identity and selection during reorder', () => {
  const binding: InputBinding = {
    version: 2,
    field: 'image',
    selected: 'a',
    files: ['a.png', 'b.png'],
    entries: [
      { id: 'a', label: 'A', source: { kind: 'file', file: 'a.png' } },
      { id: 'b', label: 'B', source: { kind: 'file', file: 'b.png' } },
    ],
  };
  const moved = moveInputEntry(binding, 'a', 1);
  expect(moved.entries.map((entry) => entry.id)).toEqual(['b', 'a']);
  expect(moved.selected).toBe('a');
  expect(binding.entries[0]?.id).toBe('a');
  expect(moveInputEntry(binding, 'a', -1)).toBe(binding);
});

test.each(['alpha', 'red', 'green', 'blue'])(
  'preserves soft coverage through the selected %s channel',
  (channel) => {
    const source = Uint8Array.from([0, 1, 127, 128, 254, 255]);
    const image = maskSourceImage(encodeCanvasRaster(6, 1, 'coverage8', source));
    const decoded = decodeCanvasRaster(interpretMaskSource(image, channel));
    expect(decoded).toEqual(source);
  },
);

test('rejects corrupt persisted mask identities instead of silently dropping or rebinding entries', () => {
  expect(readInputBinding({}, 'mask')).toBeNull();
  expect(() =>
    readInputBinding(
      {
        sugarcubes_canvas_masks: { version: 2, field: 'image', selected: 'missing', entries: [] },
      },
      'mask',
    ),
  ).toThrow();
});

test('scenes without loaders keep their captured workflow without cloning it or reading asset ports', async () => {
  const catalog = new ComfyInputLoaders();
  const ports = jest.spyOn(catalog, 'assetPorts');
  const resolve = jest.fn(async () => null);
  let copies = 0;
  const workflow = {
    nodes: [
      {
        id: 1,
        type: 'PromptStudio',
        subgraph: { nodes: [{ id: 2, type: 'PrimitiveStringMultiline' }] },
      },
    ],
    toJSON() {
      copies++;
      return { nodes: this.nodes };
    },
  };
  for (let i = 0; i < 100; i++) {
    const payload = { workflow, output: { '1:2': { inputs: { value: String(i) } } } };
    const projection = await inputWorkflowProjection(payload, catalog, resolve);
    expect(projection.payload).toBe(payload);
    expect(projection.targets).toEqual([]);
  }
  expect(copies).toBe(0);
  expect(ports).not.toHaveBeenCalled();
  expect(resolve).not.toHaveBeenCalled();
});

test.each([MASK_BINDING_KEY, IMAGE_BINDING_KEY])(
  'a missing nested loader still reports a stale %s binding',
  async (key) => {
    const payload = {
      workflow: {
        nodes: [
          {
            id: 1,
            type: 'Cube',
            subgraph: { nodes: [{ id: 2, type: 'MissingLoader', properties: { [key]: {} } }] },
          },
        ],
      },
    };
    await expect(
      inputWorkflowProjection(payload, new ComfyInputLoaders(), async () => null),
    ).rejects.toThrow('bound source loader definition changed');
  },
);

test('scenes share immutable asset ports until ComfyUI supplies new definitions', () => {
  const catalog = new ComfyInputLoaders();
  catalog.define({ Loader: { output: ['IMAGE', 'MASK'] } });
  const first = catalog.assetPorts();
  expect(catalog.assetPorts()).toBe(first);
  catalog.define({ Loader: { output: ['IMAGE'] } });
  expect(first.get('Loader')?.outputs).toEqual(['image', 'mask']);
  expect(catalog.assetPorts().get('Loader')?.outputs).toEqual(['image']);
});
