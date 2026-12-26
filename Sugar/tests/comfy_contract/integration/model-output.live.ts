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
/** Exercise model output through native execution, history, storage and GLB decoding. */
import type { APIRequestContext } from '@playwright/test';
import UPNG from 'upng-js';
import { expect, test } from '../support/LiveComfy.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

interface GltfMesh {
  meshes: {
    primitives: {
      attributes: Record<'POSITION' | 'TEXCOORD_0' | 'COLOR_0', number>;
      indices: number;
      material: number;
    }[];
  }[];
  accessors: {
    bufferView: number;
    byteOffset?: number;
    componentType: number;
    count: number;
    type: string;
  }[];
  bufferViews: { byteOffset?: number; byteLength: number; byteStride?: number }[];
  materials: {
    extensions?: object;
    doubleSided: boolean;
    pbrMetallicRoughness: {
      baseColorTexture?: { index: number };
      metallicFactor: number;
      roughnessFactor: number;
    };
  }[];
  textures: { source: number }[];
  images: { mimeType: string; bufferView: number }[];
}

/** Decode the referenced accessors and material, independent of buffer ordering and generated filenames. */
function readMesh(bytes: Buffer) {
  expect(bytes.toString('ascii', 0, 4)).toBe('glTF');
  expect(bytes.readUInt32LE(4)).toBe(2);
  expect(bytes.readUInt32LE(8)).toBe(bytes.length);
  expect(bytes.toString('ascii', 16, 20)).toBe('JSON');
  const end = 20 + bytes.readUInt32LE(12);
  const model = JSON.parse(bytes.toString('utf8', 20, end)) as GltfMesh;
  expect(bytes.readUInt32LE(end + 4)).toBe(0x004e4942);
  const bin = bytes.subarray(end + 8, end + 8 + bytes.readUInt32LE(end));
  const primitive = model.meshes[0]!.primitives[0]!;
  function samples(index: number, shape: string, width: number): number[] {
    const accessor = model.accessors[index]!;
    expect(accessor.type).toBe(shape);
    const view = model.bufferViews[accessor.bufferView]!;
    const start = (view.byteOffset ?? 0) + (accessor.byteOffset ?? 0);
    const readers: Record<number, [number, (offset: number) => number]> = {
      5121: [1, (at) => bin.readUInt8(at)],
      5123: [2, (at) => bin.readUInt16LE(at)],
      5125: [4, (at) => bin.readUInt32LE(at)],
      5126: [4, (at) => bin.readFloatLE(at)],
    };
    const reader = readers[accessor.componentType];
    if (!reader) throw new Error(`Unhandled native GLB component ${accessor.componentType}`);
    const [size, read] = reader;
    return Array.from({ length: accessor.count }, (_, i) =>
      Array.from({ length: width }, (_, j) =>
        read(start + i * (view.byteStride ?? width * size) + j * size),
      ),
    ).flat();
  }
  const material = model.materials[primitive.material]!;
  const textureRef = material.pbrMetallicRoughness.baseColorTexture;
  let texturePixels: { size: number[]; pixels: number[] } | null = null;
  if (textureRef) {
    const texture = model.textures[textureRef.index]!;
    const image = model.images[texture.source]!;
    expect(image.mimeType).toBe('image/png');
    const view = model.bufferViews[image.bufferView]!;
    const start = view.byteOffset ?? 0;
    const png = UPNG.decode(Uint8Array.from(bin.subarray(start, start + view.byteLength)).buffer);
    texturePixels = {
      size: [png.width, png.height],
      pixels: Array.from(new Uint8Array(UPNG.toRGBA8(png)[0]!)),
    };
  }
  return {
    positions: samples(primitive.attributes.POSITION, 'VEC3', 3),
    indices: samples(primitive.indices, 'SCALAR', 1),
    uvs: samples(primitive.attributes.TEXCOORD_0, 'VEC2', 2),
    extensions: Object.keys(material.extensions ?? {}),
    colors: samples(primitive.attributes.COLOR_0, 'VEC3', 3),
    doubleSided: material.doubleSided,
    metallic: material.pbrMetallicRoughness.metallicFactor,
    roughness: material.pbrMetallicRoughness.roughnessFactor,
    texture: texturePixels,
  };
}

/** Put the native return shape and source location in the first line of the issue. */
function meshBatchDifference(measured: unknown): string {
  if (!isRecord(measured)) return 'The native mesh probe returned no measurements.';
  if (typeof measured.diagnosticError === 'string') return measured.diagnosticError;
  const count = measured.returnedCount;
  const shape: unknown = measured.executedReturn;
  const source =
    isRecord(shape) && Array.isArray(shape.fields)
      ? ` (${shape.fields.join(', ')}) at ${String(shape.source)}`
      : '';
  const result = typeof count === 'number' ? `${count} values` : String(measured.returnedType);
  return `get_mesh_batch_item returned ${result}${source}. SugarCubes expects four values.`;
}

async function verifyMeshOutput(
  request: APIRequestContext,
  variant: 'textured' | 'vertex-colored',
) {
  const queued = await request.post('/api/prompt', {
    data: {
      prompt: {
        '1': {
          class_type: 'SugarCompatibilityMeshSample',
          inputs: { textured: variant === 'textured' },
        },
        '2': {
          class_type: 'SugarCubes.CubeOutput',
          inputs: {
            value: ['1', 0],
            cube_id: 'fixture',
            default_alias: 'Mesh',
            instance_alias: 'Mesh',
            instance_id: 'compatibility',
            save_outputs: true,
          },
        },
      },
    },
  });
  await expect(queued).toBeOK();
  const receipt: unknown = await queued.json();
  if (!isRecord(receipt) || typeof receipt.prompt_id !== 'string')
    throw new Error('Missing mesh execution receipt');
  const id = receipt.prompt_id;
  const history = async () => {
    const response = await request.get('/api/history/' + encodeURIComponent(id));
    await expect(response).toBeOK();
    const body: unknown = await response.json();
    return isRecord(body) ? body[id] : undefined;
  };
  await expect.poll(history).toMatchObject({ status: { completed: true, status_str: 'success' } });
  const entry = await history();
  const files: unknown =
    isRecord(entry) && isRecord(entry.outputs) && isRecord(entry.outputs['2'])
      ? entry.outputs['2']['3d']
      : undefined;
  if (!Array.isArray(files) || files.length !== 2) {
    const response = await request.get('/api/sugar-test-host/mesh-batch');
    await expect(response).toBeOK();
    const measured: unknown = await response.json();
    await test.info().attach('measured-host-state', {
      body: JSON.stringify({ files: files ?? null, meshBatch: measured }, null, 2),
      contentType: 'application/json',
    });
    throw new Error(
      `Expected two GLBs in native history, received ${Array.isArray(files) ? files.length : 'no artifact list'}. ${meshBatchDifference(measured)}`,
    );
  }
  const meshes = [];
  for (const [i, file] of files.entries()) {
    expect(file).toMatchObject({
      type: 'output',
      subfolder: '',
      filename: expect.stringMatching(/\.glb$/),
    });
    const response = await request.get('/api/view', {
      params: { filename: file.filename, subfolder: file.subfolder, type: file.type },
    });
    await expect(response).toBeOK();
    const bytes = await response.body();
    await test
      .info()
      .attach(`native-mesh-${i}.glb`, { body: bytes, contentType: 'model/gltf-binary' });
    meshes.push(readMesh(bytes));
  }
  await test.info().attach('measured-host-state', {
    body: JSON.stringify(meshes),
    contentType: 'application/json',
  });
  expect(meshes).toEqual([
    {
      positions: [0, 0, 0, 1, 0, 0, 0, 1, 0],
      indices: [0, 1, 2],
      uvs: [0, 0, 1, 0, 0, 1],
      extensions: variant === 'textured' ? [] : ['KHR_materials_unlit'],
      doubleSided: true,
      metallic: 0,
      roughness: 1,
      colors: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      texture: variant === 'textured' ? { size: [1, 1], pixels: [255, 0, 0, 255] } : null,
    },
    {
      positions: [0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1],
      indices: [0, 1, 2, 2, 3, 0],
      uvs: [0, 0, 1, 0, 1, 1, 0, 1],
      extensions: variant === 'textured' ? [] : ['KHR_materials_unlit'],
      doubleSided: true,
      metallic: 0,
      roughness: 1,
      colors: [1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1],
      texture: variant === 'textured' ? { size: [1, 1], pixels: [0, 255, 0, 255] } : null,
    },
  ]);
}

test('textured Cube output saves both native mesh batches with their geometry and materials', async ({
  request,
}) => {
  await verifyMeshOutput(request, 'textured');
});

test('vertex-colored Cube output saves both native mesh batches with their geometry and materials', async ({
  request,
}) => {
  await verifyMeshOutput(request, 'vertex-colored');
});
