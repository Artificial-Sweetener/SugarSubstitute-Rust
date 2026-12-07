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
/** Prove a field relation choice is placed beside its native control and never mistaken for it. */
import { afterEach, expect, jest, test } from '@jest/globals';
import { WorkflowRelations } from '../../../frontend/comfyui/ui/relations/application/WorkflowRelations.js';
import { NativeRelationWorkflowPort } from '../../../frontend/comfyui/ui/relations/infrastructure/NativeRelationWorkflowPort.js';
import {
  CubeRelationPresenter,
  type RelationCardView,
} from '../../../frontend/comfyui/ui/relations/presentation/CubeRelationPresenter.js';
import type { NativeGraphNode } from '../../../frontend/comfyui/ui/cube/ComfyCubeGraphBuilder.js';
import type { ComfyGraph } from '../../../frontend/comfyui/ui/types/graph.js';
import { COMFY_SELECT_TRIGGER_ID } from '../../../frontend/comfyui/ui/core/ComfyWidgetSelect.js';
import { COMFY_WHEEL_ATTRIBUTE } from '../../../frontend/comfyui/ui/core/ComfyWheelCapture.js';
import { nativeCube } from '../support/native_cube.js';

afterEach(() => document.body.replaceChildren());

/** Give each Cube an encoder whose style field shares its choices with the other Cube's. */
function encoder(id: string, field: string, value: string): NativeGraphNode {
  return {
    id,
    type: 'SugarEncoder',
    title: 'Encoder',
    mode: 0,
    pos: [0, 0],
    size: [330, 140],
    properties: {},
    inputs: [],
    outputs: [{ name: 'CONDITIONING', type: 'CONDITIONING' }],
    widgets: [
      {
        name: field,
        type: 'combo',
        value,
        options: { values: ['standard', 'scheduled'] },
      },
    ],
    connect() {},
  };
}

/** Render the Comfy select markup both the native field and the relation choice use. */
function comfySelect(): HTMLElement {
  const frame = document.createElement('div');
  frame.setAttribute(COMFY_WHEEL_ATTRIBUTE, '');
  const trigger = document.createElement('button');
  trigger.dataset.testid = COMFY_SELECT_TRIGGER_ID;
  frame.append(trigger);
  return frame;
}

test('a row that holds only its relation choice keeps the choice shown instead of failing the presentation', () => {
  const graph: ComfyGraph = {
    _nodes: [
      nativeCube('a', [encoder('encode', 'tone', 'standard')], 0),
      nativeCube('b', [encoder('encode', 'tone', 'scheduled')], 800),
    ],
    extra: {},
  };
  const relations = new WorkflowRelations(
    new NativeRelationWorkflowPort(
      () => graph,
      document,
      console,
      () => null,
    ),
  );
  const snapshot = relations.reconcile();
  const rows = new Map<string, HTMLElement>();
  const views: RelationCardView[] = snapshot.nodes.map((contract) => {
    const field = snapshot.fields.find((candidate) => candidate.nodeId === contract.id)!;
    const root = document.createElement('article');
    const row = document.createElement('div');
    row.append(comfySelect());
    root.append(row);
    document.body.append(root);
    rows.set(contract.id, row);
    return {
      nodeId: contract.id,
      surface: {
        root,
        header: null,
        rows: new Map([[field.name, row]]),
        canvas: null,
        canvasFields: new Map(),
        canvasTitle: false,
      },
    };
  });
  const reportError = jest.fn();
  const presenter = new CubeRelationPresenter(document, relations, () => views, reportError, {
    mount: () => {
      throw new Error('Choice fields use relation choices');
    },
    mountChoice: (root) => {
      root.append(comfySelect());
      return { update: jest.fn(), dispose: jest.fn() };
    },
  });
  presenter.reconcile();
  const row = rows.get(snapshot.nodes[1]!.id)!;
  const [native, choice] = [...row.children] as HTMLElement[];
  expect(choice?.classList.contains('sc-field-relation')).toBe(true);

  // A reopened workflow renders the row again before Comfy mounts its own select.
  native!.remove();
  expect(() => presenter.reconcile()).not.toThrow();
  expect([...row.children]).toEqual([choice]);
  expect(choice!.hidden || choice!.style.display === 'none').toBe(false);

  // Comfy's select arrives and the choice stands in for it again.
  const remounted = comfySelect();
  row.prepend(remounted);
  presenter.reconcile();
  expect([...row.children]).toEqual([remounted, choice]);
  expect(reportError).not.toHaveBeenCalled();
});
