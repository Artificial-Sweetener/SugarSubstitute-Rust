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

import { describe, expect, test } from '@jest/globals';
import {
  WORKFLOW_WIDGET_VALUES_KEY,
  attachWorkflowWidgetSnapshots,
  captureNodeWidgetValues,
} from '../../../frontend/comfyui/ui/graph/WorkflowWidgetSnapshotCapture.js';

import { readWidgetValue } from '../../../frontend/comfyui/ui/graph/Markers.js';
import { readCurrentWidgetValue } from '../../../frontend/comfyui/ui/graph/WidgetValueSerialization.js';

describe('workflow widget snapshot capture', () => {
  test('captures serializable live widgets by stable name', () => {
    const node = {
      id: 42,
      widgets: [
        { name: 'steps', value: 30 },
        { name: 'cfg', value: 7.0 },
        { name: 'Create cube', value: null, type: 'button' },
        { name: 'decoration', value: 'ignored', options: { serialize: false } },
      ],
    };

    expect(captureNodeWidgetValues(node)).toEqual({ steps: 30, cfg: 7.0 });
  });

  test('attaches snapshots to workflow nodes without changing cube schema data', () => {
    const workflow: { nodes: Array<Record<string, unknown>> } = {
      nodes: [{ id: 42, type: 'KSampler' }],
    };
    const graph = {
      _nodes: [
        {
          id: 42,
          widgets: [
            { name: 'steps', value: 30 },
            { name: 'sampler_name', value: 'euler' },
          ],
        },
      ],
    };

    attachWorkflowWidgetSnapshots(workflow, graph);

    expect(workflow.nodes[0][WORKFLOW_WIDGET_VALUES_KEY]).toEqual({
      steps: 30,
      sampler_name: 'euler',
    });
  });

  test('attaches snapshots to live subgraph nodes by definition id', () => {
    const workflow: {
      nodes: Array<Record<string, unknown>>;
      definitions: {
        subgraphs: Array<{ id: string; nodes: Array<Record<string, unknown>> }>;
      };
    } = {
      nodes: [],
      definitions: {
        subgraphs: [
          {
            id: 'cube-definition',
            nodes: [
              {
                id: 124,
                type: 'KSamplerSelect',
                inputs: [
                  {
                    name: 'sampler_name',
                    link: 267,
                    widget: { name: 'sampler_name' },
                  },
                ],
                widgets_values: ['euler'],
              },
              {
                id: 125,
                type: 'UNETLoader',
                inputs: [],
                widgets_values: ['model.safetensors', 'default'],
              },
            ],
          },
        ],
      },
    };
    const graph = {
      _nodes: [],
      _subgraphs: new Map([
        [
          'cube-definition',
          {
            _nodes: [
              { id: 124, widgets: [{ name: 'sampler_name', value: 'euler' }] },
              {
                id: 125,
                widgets: [
                  { name: 'unet_name', value: 'model.safetensors' },
                  { name: 'weight_dtype', value: 'default' },
                ],
              },
            ],
          },
        ],
      ]),
    };

    attachWorkflowWidgetSnapshots(workflow, graph);

    expect(workflow.definitions.subgraphs[0].nodes[0][WORKFLOW_WIDGET_VALUES_KEY]).toEqual({
      sampler_name: 'euler',
    });
    expect(workflow.definitions.subgraphs[0].nodes[1][WORKFLOW_WIDGET_VALUES_KEY]).toEqual({
      unet_name: 'model.safetensors',
      weight_dtype: 'default',
    });
  });

  test('persists trimmed field names, skips blank names and rejects collisions after trimming', () => {
    const node = {
      widgets: [
        { name: '  cfg ', value: 7 },
        { name: '  ', value: false },
      ],
    };
    expect(captureNodeWidgetValues(node)).toEqual({ cfg: 7 });
    node.widgets.push({ name: 'cfg', value: 8 });
    expect(() => captureNodeWidgetValues(node)).toThrow("duplicate widget name 'cfg'");
  });

  test('rejects duplicate widget identities instead of shifting values', () => {
    const node = {
      id: 42,
      widgets: [
        { name: 'cfg', value: 7 },
        { name: 'cfg', value: 8 },
      ],
    };

    expect(() => captureNodeWidgetValues(node)).toThrow("duplicate widget name 'cfg'");
  });
});

test('marker and workflow reads preserve live, previous and option value precedence', () => {
  const history = { nested: [3] };
  for (const current of [false, 0, '']) {
    const widget = {
      name: 'field',
      value: current,
      get last_value(): unknown {
        throw new Error('read past the live value');
      },
    };
    expect(readWidgetValue({ widgets: [widget] }, 'field')).toBe(current);
    expect(readCurrentWidgetValue(widget)).toBe(current);
    expect(captureNodeWidgetValues({ widgets: [widget] })).toEqual({ field: current });
  }
  const previous = {
    name: 'field',
    value: null,
    last_value: history,
    options: { value: 'option' },
  };
  expect(readWidgetValue({ widgets: [previous] }, 'field')).toBe(history);
  const copy = readCurrentWidgetValue(previous);
  expect(copy).toEqual(history);
  expect(copy).not.toBe(history);
  expect(captureNodeWidgetValues({ widgets: [previous] })).toEqual({ field: history });
  const reads: string[] = [];
  const fallback = {
    name: 'field',
    get value() {
      reads.push('current');
      return undefined;
    },
    get last_value() {
      reads.push('previous');
      return null;
    },
    get options() {
      reads.push('options');
      return {
        get value() {
          reads.push('option value');
          return history;
        },
      };
    },
  };
  expect(readWidgetValue({ widgets: [fallback] }, 'field')).toBe(history);
  expect(reads).toEqual(['current', 'previous', 'options', 'option value']);
  expect(readWidgetValue({ widgets: [] }, 'field')).toBe('');
  expect(readWidgetValue({ widgets: [{ name: 'field' }] }, 'field')).toBeUndefined();
  expect(readCurrentWidgetValue(undefined)).toBeNull();
  expect(captureNodeWidgetValues({ widgets: [{ name: 'field' }] })).toEqual({});
});
