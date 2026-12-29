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

test('both widget editors open one step on the workflow root around the step of the edited graph', () => {
  for (const edit of [prompt, projected]) {
    const widget = { name: 'text', value: 'original' };
    const steps: string[] = [];
    const history = (name: string) => ({
      beforeChange(this: unknown) {
        steps.push(`${name} begins ${widget.value}`);
        Object.assign(this as object, { afterChange: () => steps.push('replacement') });
      },
      afterChange() {
        steps.push(`${name} ends ${widget.value}`);
      },
    });
    const graph = { ...history('Cube'), rootGraph: history('workflow') };
    edit({ graph }, widget, () => steps.push('callback ' + widget.value));
    expect(steps).toEqual([
      'workflow begins original',
      'Cube begins original',
      'callback edited',
      'Cube ends edited',
      'workflow ends edited',
    ]);
  }
});

test('both widget editors open one step on a graph that is the workflow root', () => {
  for (const edit of [prompt, projected]) {
    for (const names of ['itself', 'nothing', 'no graph']) {
      const graph: Record<string, unknown> = { beforeChange: jest.fn(), afterChange: jest.fn() };
      if (names === 'itself') graph.rootGraph = graph;
      if (names === 'no graph') graph.rootGraph = 0;
      const widget = { name: 'text', value: 'original' };
      const callback = jest.fn();
      edit({ graph }, widget, callback);
      expect(graph.beforeChange).toHaveBeenCalledTimes(1);
      expect(graph.afterChange).toHaveBeenCalledTimes(1);
      expect(widget.value).toBe('edited');
      expect(callback).toHaveBeenCalledTimes(1);
    }
  }
});

test('both widget editors refuse a root or a graph offering only one history hook before changing the field', () => {
  for (const edit of [prompt, projected]) {
    for (const partial of ['root', 'graph'])
      for (const hook of ['beforeChange', 'afterChange']) {
        const full = () => ({ beforeChange: jest.fn(), afterChange: jest.fn() });
        const rootGraph = partial === 'root' ? { [hook]: jest.fn() } : full();
        const own = partial === 'graph' ? { [hook]: jest.fn() } : full();
        const widget = { name: 'text', value: 'original' };
        const callback = jest.fn();
        expect(() => edit({ graph: { ...own, rootGraph } }, widget, callback)).toThrow(
          'Comfy graph history is incomplete',
        );
        for (const called of [...Object.values(rootGraph), ...Object.values(own)])
          expect(called).not.toHaveBeenCalled();
        expect(widget.value).toBe('original');
        expect(callback).not.toHaveBeenCalled();
      }
  }
});

test('both widget editors close the workflow step when the edited graph refuses to begin', () => {
  for (const edit of [prompt, projected]) {
    const widget = { name: 'text', value: 'original' };
    const rootGraph = { beforeChange: jest.fn(), afterChange: jest.fn() };
    const failure = new Error('native history failed');
    const beforeChange = () => {
      throw failure;
    };
    const graph = { rootGraph, beforeChange, afterChange: jest.fn() };
    expect(() => edit({ graph }, widget, jest.fn())).toThrow(failure);
    expect(widget.value).toBe('original');
    expect(graph.afterChange).not.toHaveBeenCalled();
    expect(rootGraph.beforeChange).toHaveBeenCalledTimes(1);
    expect(rootGraph.afterChange).toHaveBeenCalledTimes(1);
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
