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
/** Characterize native history through each user-facing widget editing path. */
import { expect, jest, test } from '@jest/globals';
import { PromptWidgetBinding } from '../../../frontend/comfyui/ui/prompt_editor/PromptWidgetBinding.js';
import { projectNativeWidgetEdits } from '../../../frontend/comfyui/ui/surface/NativeProjectedWidgetEdits.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';
import type { ComfyNode, ComfyWidget } from '../../../frontend/comfyui/ui/types/graph.js';

type Edit = (node: ComfyNode, widget: ComfyWidget, changed: () => void) => void;

const prompt: Edit = (node, widget, changed) => {
  widget.callback = changed;
  const binding = new PromptWidgetBinding(document, node, widget, () => {});
  try {
    binding.commit('edited');
  } finally {
    binding.dispose();
  }
};

const projected: Edit = (node, widget, changed) => {
  node.widgets = [widget];
  const result = projectNativeWidgetEdits(
    node,
    [{ name: widget.name, callback: changed }],
    () => true,
  );
  if (!Array.isArray(result) || !isRecord(result[0]) || typeof result[0].callback !== 'function')
    throw new Error('A native projected widget must expose its edit callback');
  result[0].callback('edited');
};

test('both widget editors capture the selected root and both methods before entering native history', () => {
  for (const edit of [prompt, projected]) {
    const widget = { name: 'text', value: 'original' };
    const steps: string[] = [];
    const root = {
      get beforeChange() {
        steps.push('read before');
        return function (this: unknown) {
          expect(this).toBe(root);
          steps.push('begin ' + widget.value);
          Object.defineProperty(root, 'afterChange', { value: () => steps.push('replacement') });
        };
      },
      get afterChange() {
        steps.push('read after');
        return function (this: unknown) {
          expect(this).toBe(root);
          steps.push('end ' + widget.value);
        };
      },
    };
    const node = {
      get rootGraph() {
        steps.push('read root');
        return steps.length === 1 ? {} : root;
      },
      graph: { beforeChange: jest.fn(), afterChange: jest.fn() },
    };
    edit(node, widget, () => steps.push('callback ' + widget.value));
    expect(steps).toEqual([
      'read root',
      'read root',
      'read before',
      'read after',
      'begin original',
      'callback edited',
      'end edited',
    ]);
    expect(node.graph.beforeChange).not.toHaveBeenCalled();
  }
});

test('both widget editors use the attached graph only when the native root is not an object', () => {
  for (const edit of [prompt, projected]) {
    for (const rootGraph of [undefined, 0, {}]) {
      const graph = { beforeChange: jest.fn(), afterChange: jest.fn() };
      const widget = { name: 'text', value: 'original' };
      const callback = jest.fn();
      edit({ rootGraph, graph }, widget, callback);
      expect(graph.beforeChange).toHaveBeenCalledTimes(typeof rootGraph === 'object' ? 0 : 1);
      expect(graph.afterChange).toHaveBeenCalledTimes(typeof rootGraph === 'object' ? 0 : 1);
      expect(widget.value).toBe('edited');
      expect(callback).toHaveBeenCalledTimes(1);
    }
  }
});

test('both widget editors refuse a root offering only one history hook before changing the field', () => {
  for (const edit of [prompt, projected]) {
    for (const rootGraph of [{ beforeChange: jest.fn() }, { afterChange: jest.fn() }]) {
      const graph = { beforeChange: jest.fn(), afterChange: jest.fn() };
      const widget = { name: 'text', value: 'original' };
      const callback = jest.fn();
      expect(() => edit({ rootGraph, graph }, widget, callback)).toThrow(
        'Comfy graph history is incomplete',
      );
      for (const hook of [...Object.values(rootGraph), graph.beforeChange, graph.afterChange])
        expect(hook).not.toHaveBeenCalled();
      expect(widget.value).toBe('original');
      expect(callback).not.toHaveBeenCalled();
    }
  }
});

test('both widget editors propagate a failed begin before mutation and a failed finish after mutation', () => {
  for (const edit of [prompt, projected]) {
    const widget = { name: 'text', value: 'original' };
    const failure = new Error('native history failed');
    const fail = () => {
      throw failure;
    };
    const graph = { beforeChange: jest.fn<() => void>(fail), afterChange: jest.fn<() => void>() };
    const callback = jest.fn();
    expect(() => edit({ graph }, widget, callback)).toThrow(failure);
    expect(widget.value).toBe('original');
    expect(callback).not.toHaveBeenCalled();
    expect(graph.afterChange).not.toHaveBeenCalled();
    graph.beforeChange.mockImplementation(() => {});
    graph.afterChange.mockImplementation(fail);
    expect(() =>
      edit({ graph }, widget, () => {
        throw new Error('widget rejected');
      }),
    ).toThrow(failure);
    expect(widget.value).toBe('edited');
    expect(graph.afterChange).toHaveBeenCalledTimes(1);
  }
});
