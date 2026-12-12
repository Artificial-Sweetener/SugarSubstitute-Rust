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
/** Verify decoded Comfy image lookup across root and nested graph nodes. */

import { ComfyGraphPreviewImageSource } from '../../../frontend/comfyui/ui/surface/ComfyGraphPreviewImageSource.js';

describe('ComfyGraphPreviewImageSource', () => {
  test('finds a nested graph-node image while ignoring cache-busting parameters', () => {
    const image = document.createElement('img');
    image.src = '/view?filename=result.png&type=temp&subfolder=&preview=webp&t=first';
    Object.defineProperties(image, {
      naturalWidth: { value: 1440 },
      naturalHeight: { value: 2016 },
    });
    const rootGraph = {
      _nodes: [
        {
          subgraph: {
            _nodes: [{ imgs: [image] }],
          },
        },
      ],
    };
    const source = new ComfyGraphPreviewImageSource(document, rootGraph);

    expect(source.find('/view?filename=result.png&type=temp&subfolder=&t=second')).toBe(image);
  });

  test('locator fallback skips undecoded and non-image entries and survives a graph cycle', () => {
    const pending = document.createElement('img');
    const decoded = document.createElement('img');
    decoded.src = '/view?filename=ready.png';
    Object.defineProperties(decoded, { naturalWidth: { value: 2 }, naturalHeight: { value: 3 } });
    const leaf = { id: 0, imgs: [pending, {}, decoded] };
    const root = { nodes: [leaf, { id: 'ignored', imgs: { 0: decoded, length: 1 } }] };
    Object.assign(leaf, { subgraph: root });
    const source = new ComfyGraphPreviewImageSource(document, root);
    expect(source.find('blob:pending', '0')).toBe(decoded);
    expect(source.find('blob:pending', 'ignored')).toBeNull();
  });

  test('reads the live graph again after validating an attached subgraph', () => {
    const image = document.createElement('img');
    Object.defineProperties(image, { naturalWidth: { value: 1 }, naturalHeight: { value: 1 } });
    let reads = 0;
    const node = {
      id: 'outer',
      get subgraph() {
        return ++reads === 1 ? {} : { nodes: [{ id: 'inner', imgs: [image] }] };
      },
    };
    const source = new ComfyGraphPreviewImageSource(document, { nodes: [node] });
    expect(source.find('blob:transient', 'outer:inner')).toBe(image);
    expect(reads).toBe(2);
  });

  test('ignores decoded images belonging to another Comfy output', () => {
    const image = document.createElement('img');
    image.src = '/view?filename=other.png&type=temp&subfolder=';
    Object.defineProperties(image, {
      naturalWidth: { value: 512 },
      naturalHeight: { value: 512 },
    });
    const source = new ComfyGraphPreviewImageSource(document, {
      _nodes: [{ imgs: [image] }],
    });

    expect(source.find('/view?filename=expected.png&type=temp&subfolder=')).toBeNull();
  });

  test('uses the source locator when Comfy exposes a transient media URL', () => {
    const image = document.createElement('img');
    image.src = '/view?filename=decoded.png&type=temp&subfolder=';
    Object.defineProperties(image, {
      naturalWidth: { value: 512 },
      naturalHeight: { value: 768 },
    });
    const source = new ComfyGraphPreviewImageSource(document, {
      id: 'root-workflow',
      _nodes: [{ id: 2315, imgs: [image] }],
    });

    expect(source.find('blob:transient-preview', '2315')).toBe(image);
  });

  test('preview locators trim string node IDs and retain the enclosing path for non-finite IDs', () => {
    const image = document.createElement('img');
    Object.defineProperties(image, { naturalWidth: { value: 1 }, naturalHeight: { value: 1 } });
    const root = {
      nodes: [{ id: '  outer  ', subgraph: { nodes: [{ id: Infinity, imgs: [image] }] } }],
    };
    const source = new ComfyGraphPreviewImageSource(document, root);
    expect(source.find('blob:unknown', 'outer')).toBe(image);
    expect(source.find('blob:unknown', 'outer:Infinity')).toBeNull();
    expect(source.find('blob:unknown', '  outer  ')).toBeNull();
  });

  test('uses the flattened Cube instance path for an internal detail preview', () => {
    const image = document.createElement('img');
    image.src = '/view?filename=decoded-detail.png&type=temp&subfolder=';
    Object.defineProperties(image, {
      naturalWidth: { value: 960 },
      naturalHeight: { value: 1344 },
    });
    const source = new ComfyGraphPreviewImageSource(document, {
      _nodes: [
        {
          id: 'container-definition',
          subgraph: {
            id: 'definition',
            _nodes: [{ id: 'detailer', imgs: [image] }],
          },
        },
      ],
    });

    expect(
      source.find('blob:simple-syrup-full-context-detail-preview', 'container-definition:detailer'),
    ).toBe(image);
  });
});

test('a repeated definition keeps each preview locator even with a cyclic child', () => {
  const image = document.createElement('img');
  Object.defineProperties(image, { naturalWidth: { value: 1 }, naturalHeight: { value: 1 } });
  const leaf = { id: 1, imgs: [image] };
  const shared = { nodes: [leaf] };
  const root = {
    nodes: [
      { id: 'a', subgraph: shared },
      { id: 'b', subgraph: shared },
    ],
  };
  Object.assign(leaf, { subgraph: root });
  const source = new ComfyGraphPreviewImageSource(document, root);
  for (const id of ['a:1', 'b:1']) expect(source.find('blob:transient', id)).toBe(image);
  expect(source.find('blob:transient', 'b:1:a:1')).toBeNull();
});
