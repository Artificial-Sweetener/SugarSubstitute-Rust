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
/** Preserve the distinct native graph container ID and pointer layer class, including reparented canvases. */
import { expect, jest, test } from '@jest/globals';
import {
  graphChromeLayer,
  mountBehindGraphChrome,
} from '../../../frontend/comfyui/ui/core/ComfyGraphChromeLayer.js';
import { ProximityPointerMoveTracker } from '../../../frontend/comfyui/ui/overlays/proximity/ProximityPointerMoveTracker.js';

test.each([
  { chromeLevel: '999', level: '998' },
  { chromeLevel: '', level: 'auto' },
])(
  'a surface of ours stands between the graph and ComfyUI’s own controls (their level: $chromeLevel)',
  ({ chromeLevel, level }) => {
    const root = document.createElement('div');
    root.id = 'graph-canvas-container';
    const graph = document.createElement('div');
    const chrome = document.createElement('div');
    chrome.style.zIndex = chromeLevel;
    chrome.innerHTML = '<div class="graph-canvas-panel"></div>';
    root.append(graph, chrome);
    const surface = document.createElement('div');
    mountBehindGraphChrome(root, surface);
    expect([...root.children]).toEqual([graph, surface, chrome]);
    expect(surface.style.zIndex).toBe(level);
  },
);

test('resolves chrome only under the native container ID and attaches pointer events to the class or immediate parent', () => {
  const root = document.createElement('div');
  root.id = 'graph-canvas-container';
  const chrome = document.createElement('section');
  const panel = document.createElement('div');
  panel.className = 'graph-canvas-panel';
  chrome.append(panel);
  const layer = document.createElement('div');
  layer.className = 'graph-canvas-container';
  const parent = document.createElement('div');
  const canvas = document.createElement('canvas');
  root.append(chrome, layer);
  layer.append(parent);
  parent.append(canvas);
  for (const unrelated of ['graph-canvas', 'graph-canvas-panel-preview']) {
    panel.className = unrelated;
    expect(graphChromeLayer(root)).toBeNull();
  }
  panel.className = 'graph-canvas-panel';
  expect(graphChromeLayer(root)).toBe(chrome);
  root.removeAttribute('id');
  root.className = 'graph-canvas-container';
  expect(graphChromeLayer(root)).toBeNull();
  root.className = '';
  root.id = 'graph-canvas-container';

  const onLayer = jest.spyOn(layer, 'addEventListener');
  const onParent = jest.spyOn(parent, 'addEventListener');
  const onCanvas = jest.spyOn(canvas, 'addEventListener');
  const tracker = new ProximityPointerMoveTracker({
    isProximityEnabled: () => true,
    schedulePreview() {},
  });
  const graph = {};
  tracker.attach(canvas, { graph });
  tracker.attach(canvas, { graph });
  expect(onLayer.mock.calls.filter(([type]) => type === 'pointermove')).toHaveLength(1);
  expect(onParent).not.toHaveBeenCalled();
  layer.className = '';
  tracker.attach(canvas, { graph });
  expect(onParent.mock.calls.filter(([type]) => type === 'pointermove')).toHaveLength(1);
  expect(onCanvas).not.toHaveBeenCalled();
  canvas.remove();
  tracker.attach(canvas, { graph });
  expect(onCanvas.mock.calls.filter(([type]) => type === 'pointermove')).toHaveLength(1);
});

test('a reused canvas drops the retired drag and settles the new drag once', () => {
  const canvas = document.createElement('canvas');
  const frames: FrameRequestCallback[] = [];
  const schedulePreview = jest.fn();
  const tracker = new ProximityPointerMoveTracker(
    { isProximityEnabled: () => true, schedulePreview },
    { raf: (callback) => frames.push(callback) },
  );
  const node = { id: 5, pos: [0, 0] as [number, number] };
  const graph = { _nodes: [node] };
  const bind = () => tracker.attach(canvas, { graph, node_dragged: node });
  function drag() {
    node.pos[0]++;
    for (const name of ['pointermove', 'mousemove', 'pointerup', 'mouseup'])
      canvas.dispatchEvent(new Event(name));
  }
  const release = bind();
  drag();
  expect(schedulePreview).toHaveBeenCalledTimes(1);
  release!();
  const current = bind();
  release!();
  while (frames.length) frames.shift()?.(0);
  expect(schedulePreview).toHaveBeenCalledTimes(1);
  drag();
  while (frames.length) frames.shift()?.(0);
  expect(schedulePreview).toHaveBeenCalledTimes(3);
  expect(schedulePreview).toHaveBeenLastCalledWith({ graph });
  current!();
  drag();
  expect(schedulePreview).toHaveBeenCalledTimes(3);
});
