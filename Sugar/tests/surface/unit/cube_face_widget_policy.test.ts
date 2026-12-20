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
/** Verify effective Cube-face widget ownership independently from native rendering. */

import {
  comfyDomWidgetVisible,
  comfyNodeWidgetVisibility,
} from '../../../frontend/comfyui/ui/surface/ComfyWidgetDisclosure.js';
import { describe, expect, jest, test } from '@jest/globals';

import {
  createCubeFaceNodeData,
  withCubeFaceNodePresentation,
} from '../../../frontend/comfyui/ui/surface/CubeFaceNodePresentationPolicy.js';
import {
  cubeFaceRevealableWidgets,
  cubeFaceUnconsumedWidgets,
  cubeFaceVisibleWidgets,
  isCubeFaceWidgetConsumed,
} from '../../../frontend/comfyui/ui/surface/CubeFaceWidgetPolicy.js';
import type { ComfyNode, ComfyWidget } from '../../../frontend/comfyui/ui/types/graph.js';
import { nativeAdvancedInputControl } from '../../../frontend/comfyui/ui/surface/NativeAdvancedInputControl.js';
import { readNativeWidgetOrigins } from '../../../frontend/comfyui/ui/surface/NativeWidgetOrigins.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';

test('retains advanced disclosure as an explicit native capability while collapsed', () => {
  let refreshes = 0;
  const node: ComfyNode = {
    flags: { collapsed: true },
    showAdvanced: true,
    widgets: [{ name: 'tile_size', type: 'number', value: 512, options: { advanced: true } }],
  };
  const data = createCubeFaceNodeData({ widgets: [] }, node, () => {
    refreshes++;
  });
  const control = data.sugarcubesAdvancedInputs;
  if (
    !isRecord(control) ||
    typeof control.shown !== 'function' ||
    typeof control.setShown !== 'function'
  )
    throw new Error('Missing advanced capability');
  expect(control.shown()).toBe(true);
  control.setShown(false);
  expect(node.showAdvanced).toBe(false);
  expect(node.flags?.collapsed).toBe(true);
  expect(refreshes).toBe(1);
  control.setShown(false);
  expect(refreshes).toBe(1);
});

test('only boolean true on a presented native field enables advanced disclosure', () => {
  const widget: ComfyWidget = { name: 'steps', advanced: 'true', options: { advanced: 1 } };
  const beforeChange = jest.fn(),
    afterChange = jest.fn(),
    refresh = jest.fn();
  const node: ComfyNode = { widgets: [widget], graph: { beforeChange, afterChange } };
  expect(nativeAdvancedInputControl(node, refresh)).toBeNull();
  widget.advanced = false;
  widget.options = { advanced: true };
  expect(nativeAdvancedInputControl(node, refresh)).not.toBeNull();
  widget.advanced = true;
  widget.options = { advanced: false };
  const control = nativeAdvancedInputControl(node, refresh);
  expect(control?.shown()).toBe(false);
  control?.setShown(true);
  control?.setShown(true);
  expect(control?.shown()).toBe(true);
  control?.setShown(false);
  expect(node.showAdvanced).toBe(false);
  expect(beforeChange).toHaveBeenCalledTimes(2);
  expect(afterChange).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalledTimes(2);
});

test('preserves promoted field origins only in transient render data, including renamed copies', () => {
  const callback = jest.fn();
  const widget = { name: 'Detector', value: 'bbox/face_yolov8n.pt', callback };
  const leaf: ComfyNode = {
    id: 'loader',
    type: 'SimpleSyrup.LoadUltralyticsModel',
    inputs: [{ name: 'model_name', widget: { name: 'model_name' } }],
  };
  const node: ComfyNode = {
    id: 'boundary',
    type: 'native-subgraph-uuid',
    widgets: [widget],
    inputs: [{ name: 'Detector', widget: { name: 'Detector' } }],
    subgraph: {},
    isSubgraphNode: () => true,
    resolveSubgraphInputLinks: () => [{ inputNode: leaf, link: { target_slot: 0 } }],
  };
  const data = createCubeFaceNodeData({ widgets: [widget] }, node);
  expect(data.widgets).toEqual([
    {
      ...widget,
      sugarcubesNativeWidgetOrigins: [
        { classType: 'SimpleSyrup.LoadUltralyticsModel', inputName: 'model_name' },
      ],
    },
  ]);
  expect(widget).not.toHaveProperty('sugarcubesNativeWidgetOrigins');
  expect(node.widgets?.[0]).toBe(widget);
  const projected = Array.isArray(data.widgets) ? data.widgets[0] : undefined;
  expect(projected).not.toBe(widget);
  expect(readNativeWidgetOrigins({ ...projected, name: 'Renamed detector' })).toEqual([
    { classType: 'SimpleSyrup.LoadUltralyticsModel', inputName: 'model_name' },
  ]);
});

describe('CubeFaceWidgetPolicy', () => {
  test('retains collapsed card eligibility while respecting hidden widgets and restoring flags on failure', () => {
    const visible = { name: 'steps' };
    const hidden = { name: 'secret', hidden: true };
    const flags = { collapsed: true, pinned: true };
    const node: ComfyNode = {
      flags,
      widgets: [visible, hidden],
      isWidgetVisible(widget: { hidden?: boolean }): boolean {
        return !this.flags?.collapsed && !widget.hidden;
      },
    };
    expect(cubeFaceVisibleWidgets(node)).toEqual([visible]);
    expect(node.flags).toBe(flags);
    expect(flags.collapsed).toBe(true);
    node.isWidgetVisible = (): never => {
      throw new Error('Custom visibility failed');
    };
    expect(() => cubeFaceVisibleWidgets(node)).toThrow('Custom visibility failed');
    expect(node.flags).toBe(flags);
  });
  test('excludes widgets supplied through singular or plural input links', () => {
    const prompt = { name: 'text', value: 'stale prompt' };
    const style = { name: 'style', value: 'cinematic' };
    const seed = { name: 'seed', value: 1 };
    const node: ComfyNode = {
      widgets: [prompt, style, seed],
      inputs: [
        { name: 'text', link: 0, widget: { name: 'text' } },
        { name: 'style', links: ['style-link'], widget: { name: 'style' } },
        { name: 'seed', link: null, widget: { name: 'seed' } },
      ],
    };

    expect(isCubeFaceWidgetConsumed(node, prompt)).toBe(true);
    expect(isCubeFaceWidgetConsumed(node, style)).toBe(true);
    expect(isCubeFaceWidgetConsumed(node, seed)).toBe(false);
    expect(cubeFaceUnconsumedWidgets(node)).toEqual([seed]);
    expect(cubeFaceVisibleWidgets(node)).toEqual([seed]);
  });

  test('uses adjacent widget identity and retains unrelated or host-hidden controls correctly', () => {
    const prompt = { name: 'text' };
    const hidden = { name: 'advanced' };
    const node: ComfyNode = {
      widgets: [prompt, hidden],
      inputs: [{ name: 'text', link: 12 }],
      isWidgetVisible: jest.fn((widget) => widget !== hidden),
    };

    expect(cubeFaceUnconsumedWidgets(node)).toEqual([prompt, hidden]);
    expect(cubeFaceVisibleWidgets(node)).toEqual([prompt]);
  });

  test('projects only effective widgets into Vue data without mutating graph ownership', () => {
    const consumed = { name: 'text', value: 'stale prompt' };
    const editable = { name: 'strength', value: 0.7 };
    const widgets = [consumed, editable];
    const node: ComfyNode = {
      widgets,
      inputs: [{ name: 'text', link: 9, widget: { name: 'text' } }],
    };

    const projected = createCubeFaceNodeData(
      { widgets, inputs: node.inputs, outputs: [{ name: 'CONDITIONING' }] },
      node,
    );

    expect(projected.widgets).toEqual([editable]);
    expect(projected.inputs).toEqual([]);
    expect(projected.outputs).toEqual([]);
    expect(node.widgets).toBe(widgets);
  });

  test('temporarily masks consumed widgets during native operations and restores exact state', () => {
    const consumed = { name: 'text' };
    const editable = { name: 'strength' };
    const widgets = [consumed, editable];
    const node: ComfyNode = {
      widgets,
      inputs: [{ name: 'text', link: 4, widget: { name: 'text' } }],
    };

    withCubeFaceNodePresentation(node, () => {
      expect(node.widgets).toEqual([editable]);
    });

    expect(node.widgets).toBe(widgets);
  });
});

test('disclosure eligibility includes advanced controls but excludes hidden and consumed content', () => {
  const basic = { name: 'steps' };
  const advanced = { name: 'tile_size', advanced: true };
  const hidden = { name: 'secret', hidden: true };
  const flags = { collapsed: true };
  const node: ComfyNode = {
    flags,
    widgets: [basic, advanced, hidden],
    inputs: [{ widget: { name: 'steps' }, link: 7 }],
    isWidgetVisible(widget: ComfyWidget): boolean {
      return (
        !this.flags?.collapsed && !widget.hidden && (!widget.advanced || this.showAdvanced === true)
      );
    },
  };
  expect(cubeFaceRevealableWidgets(node)).toEqual([advanced]);
  expect(Object.hasOwn(node, 'showAdvanced')).toBe(false);
  expect(node.flags).toBe(flags);
  node.isWidgetVisible = (): never => {
    throw new Error('Visibility failed');
  };
  expect(() => cubeFaceRevealableWidgets(node)).toThrow('Visibility failed');
  expect(Object.hasOwn(node, 'showAdvanced')).toBe(false);
  expect(node.flags).toBe(flags);
});

test('restores native widgets when Comfy assigns through an in-place array setter', () => {
  const consumed: ComfyWidget = { name: 'seed' },
    editable: ComfyWidget = { name: 'steps' };
  const widgets = [consumed, editable];
  const node: ComfyNode = { inputs: [{ name: 'seed', widget: { name: 'seed' }, link: 1 }] };
  Object.defineProperty(node, 'widgets', {
    configurable: true,
    enumerable: true,
    get: () => widgets,
    set: (value: ComfyWidget[]) => widgets.splice(0, widgets.length, ...value),
  });
  expect(() =>
    withCubeFaceNodePresentation(node, () => {
      expect(node.widgets).toEqual([editable]);
      throw new Error('Native draw failed');
    }),
  ).toThrow('Native draw failed');
  expect(node.widgets).toBe(widgets);
  expect(node.widgets).toEqual([consumed, editable]);
  withCubeFaceNodePresentation(node, () => expect(node.widgets).toEqual([editable]));
  expect(node.widgets).toEqual([consumed, editable]);
});

test('a converted socket hides its bound widget while preserving a distinct socket label', () => {
  const bound = { name: 'strength' };
  const label = { name: 'port' };
  const node: ComfyNode = {
    widgets: [bound, label],
    inputs: [{ name: 'port', link: 0, widget: { name: ' strength ' } }],
  };
  expect(cubeFaceUnconsumedWidgets(node)).toEqual([label]);
  node.inputs = [{ name: 'port', link: 0, widget: { name: '' } }];
  expect(cubeFaceUnconsumedWidgets(node)).toEqual([bound, label]);
  node.inputs = [{ name: 'port', link: 0 }];
  expect(cubeFaceUnconsumedWidgets(node)).toEqual([bound, label]);
});

test('native visibility predicates preserve veto order, receiver identity and capture lifetime', () => {
  const events: unknown[] = [];
  const widget: ComfyWidget = {
    name: 'image',
    isVisible() {
      events.push(this === widget);
      return 0;
    },
  };
  const node: ComfyNode = {
    get isWidgetVisible() {
      events.push('node getter');
      return function (this: unknown, field: unknown) {
        events.push([this === node, field === widget]);
        return null;
      };
    },
  };
  const original = comfyNodeWidgetVisibility(node);
  expect(comfyDomWidgetVisible(node, widget)).toBe(true);
  Object.defineProperty(node, 'isWidgetVisible', {
    get() {
      throw new Error('unavailable');
    },
  });
  widget.isVisible = () => false;
  expect(comfyDomWidgetVisible(node, widget)).toBe(false);
  expect(original(widget)).toBe(true);
  expect(events).toEqual(['node getter', true, 'node getter', [true, true], [true, true]]);
  widget.isVisible = 0;
  expect(() => comfyDomWidgetVisible(node, widget)).toThrow('unavailable');
});

test.each(['read', 'write', 'cleanup', 'draw and cleanup'])(
  'restores the whole projected face after a caption fault during %s',
  (phase) => {
    const first: ComfyWidget = { name: 'width', options: { tooltip: 'Width' } };
    const second: ComfyWidget = { name: 'height', options: { tooltip: 'Height' } };
    const failure = new Error('native caption');
    const drawError = new Error('native draw');
    let projected = false;
    Object.defineProperty(second, 'label', {
      get() {
        if (phase === 'read') throw failure;
        return projected ? 'Height' : undefined;
      },
      set(value: unknown) {
        if (phase === 'write' || projected) throw failure;
        projected = value === 'Height';
      },
    });
    const flags = { collapsed: true };
    const widgets = [first, second];
    const node: ComfyNode = { flags, widgets };
    const draw = jest.fn(() => {
      if (phase === 'draw and cleanup') throw drawError;
    });
    let caught: unknown;
    try {
      withCubeFaceNodePresentation(node, draw);
    } catch (error) {
      caught = error;
    }
    expect(draw).toHaveBeenCalledTimes(phase.includes('cleanup') ? 1 : 0);
    expect(node.widgets).toBe(widgets);
    expect(node.flags).toBe(flags);
    expect(Object.hasOwn(first, 'label')).toBe(false);
    expect(Object.hasOwn(node, 'widgets_up')).toBe(false);
    expect(Object.hasOwn(node, 'widgets_start_y')).toBe(false);
    if (phase === 'draw and cleanup') {
      expect(caught).toBeInstanceOf(AggregateError);
      expect((caught as AggregateError).errors).toEqual([drawError, failure]);
    } else expect(caught).toBe(failure);
  },
);
