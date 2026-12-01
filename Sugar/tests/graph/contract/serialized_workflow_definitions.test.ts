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
/** The saved workflow envelope has distinct capture and re-read semantics across its consumers. */
import { expect, test } from '@jest/globals';
import {
  serializedWorkflowSubgraphs,
  declaredWorkflowSubgraphs,
  executionWorkflowSubgraphs,
  widgetSnapshotSubgraphs,
  replaceWorkflowSubgraphs,
  imageWorkflowSubgraphs,
} from '../../../frontend/comfyui/ui/graph/ComfyWorkflowDefinitions.js';

test('workflow definition readers preserve envelope and array getter timing', () => {
  const read = (inspect: (value: Record<string, unknown>) => unknown) => {
    const seen: string[] = [];
    let envelopes = 0;
    const result = inspect({
      get definitions() {
        const index = ++envelopes;
        seen.push('envelope ' + String(index));
        return {
          get subgraphs() {
            seen.push('subgraphs ' + String(index));
            return [index];
          },
        };
      },
    });
    return { seen, result };
  };
  for (const inspect of [serializedWorkflowSubgraphs, declaredWorkflowSubgraphs]) {
    expect(read(inspect)).toEqual({
      seen: ['envelope 1', 'envelope 2', 'subgraphs 2'],
      result: [2],
    });
  }
  expect(read(imageWorkflowSubgraphs)).toEqual({
    seen: ['envelope 1', 'subgraphs 1'],
    result: [1],
  });
  expect(read(executionWorkflowSubgraphs)).toEqual({
    seen: ['envelope 1', 'envelope 2', 'subgraphs 2', 'envelope 3', 'subgraphs 3'],
    result: [3],
  });
  expect(read(widgetSnapshotSubgraphs)).toEqual({
    seen: ['envelope 1', 'envelope 2', 'subgraphs 2', 'subgraphs 2'],
    result: [2],
  });
});

test('empty, malformed and array-shaped definition envelopes keep their historical outcomes', () => {
  const empty: unknown[] = [];
  const withList = { definitions: Object.assign([], { subgraphs: empty }) };
  for (const inspect of [
    serializedWorkflowSubgraphs,
    declaredWorkflowSubgraphs,
    executionWorkflowSubgraphs,
    widgetSnapshotSubgraphs,
    imageWorkflowSubgraphs,
  ])
    expect(inspect(withList)).toBe(empty);
  expect(
    executionWorkflowSubgraphs(
      withList,
      (value): value is Record<string, unknown> =>
        typeof value === 'object' && value !== null && !Array.isArray(value),
    ),
  ).not.toBe(empty);
  const malformed = { definitions: { subgraphs: 'invalid' } };
  expect(serializedWorkflowSubgraphs(malformed)).toBe('invalid');
  expect(executionWorkflowSubgraphs(malformed)).toEqual([]);
  expect(serializedWorkflowSubgraphs({})).toBeUndefined();
  expect(imageWorkflowSubgraphs(null)).toBeNull();
  const original = { sibling: {}, subgraphs: empty };
  const workflow = { definitions: original };
  expect(() =>
    replaceWorkflowSubgraphs(workflow, () => {
      throw new Error('collect');
    }),
  ).toThrow('collect');
  expect(workflow.definitions).toBe(original);
  const replacement = ['live'];
  replaceWorkflowSubgraphs(workflow, () => replacement);
  expect(workflow.definitions).not.toBe(original);
  expect(workflow.definitions.sibling).toBe(original.sibling);
  expect(workflow.definitions.subgraphs).toBe(replacement);
  expect(original.subgraphs).toBe(empty);
});
