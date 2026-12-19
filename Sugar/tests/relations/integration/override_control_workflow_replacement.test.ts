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
/**
 * Prove a global override field raised for one workflow never edits the workflow that replaced it.
 *
 * ComfyUI settles a field's choice in an action after-hook, which can run after the workflow it
 * was made in has been replaced and the field mounted again for the next one.
 */
import { afterEach, expect, jest, test } from '@jest/globals';
import type { UnknownRecord } from '../../../frontend/comfyui/ui/types/common.js';
import {
  emptyRelationState,
  type FieldContract,
  type RelationState,
} from '../../../frontend/comfyui/ui/relations/domain/RelationContracts.js';
import { WorkflowRelations } from '../../../frontend/comfyui/ui/relations/application/WorkflowRelations.js';
import { GlobalOverrideToolbar } from '../../../frontend/comfyui/ui/relations/presentation/GlobalOverrideToolbar.js';
import { NativeOverrideToolbarHost } from '../../../frontend/comfyui/ui/relations/infrastructure/NativeOverrideToolbarHost.js';
import { readNativeWidgetMount } from '../../../frontend/comfyui/ui/surface/NativeWidgetMountBoundary.js';
import { valueStore } from '../../surface/support/ComfyWidgetValueStore.js';

// Comfy's number field reads its widget from the value store, by the ID it is given.
const storedNumber = { __name: 'WidgetInputNumber', props: { widgetId: {}, displayLabel: {} } };
jest.unstable_mockModule(
  '../../../frontend/comfyui/ui/surface/ComfyNativeWidgetRuntime.js',
  () => ({
    loadComfyNativeWidgetRuntime: async () => ({
      render: () => undefined,
      h: (type: unknown, props: UnknownRecord) => ({ type, props }),
      components: new Map([['WidgetInputNumber', storedNumber]]),
    }),
  }),
);
const { NativeRelationWidgetRenderer } = await import(
  '../../../frontend/comfyui/ui/relations/infrastructure/NativeRelationWidgetRenderer.js'
);

afterEach(() => document.body.replaceChildren());

const domain = { kind: 'number' as const, minimum: 0, maximum: 100, step: 1, integer: true };
const members: FieldContract[] = ['a', 'b'].map((id) => ({
  id,
  nodeId: id,
  cubeId: id,
  label: id,
  name: 'seed',
  semantic: 'seed',
  domain,
  value: 42,
}));

/** Copy saved data, as a workflow's serialized form does. */
function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** One open workflow: its saved relation state, native undo stack and unsaved-change mark. */
interface Workflow {
  state: RelationState;
  readonly undo: RelationState[];
  dirty: boolean;
}

/** A workflow whose shared seed is pinned, so both workflows present the same field alike. */
function workflow(): Workflow {
  const state = emptyRelationState();
  state.overrides.seed = { enabled: true, value: 42, seedMode: 'fixed' };
  return { state, undo: [], dirty: false };
}

/** Let the renderer's runtime arrive and its mount settle. */
async function settle(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let index = 0; index < 4; index++) await Promise.resolve();
}

function setup() {
  const store = valueStore({ held: true });
  const vueApp = document.createElement('div');
  vueApp.id = 'vue-app';
  Reflect.set(vueApp, '__vue_app__', {
    _context: {},
    config: { globalProperties: { $pinia: { _s: new Map([['widgetValue', store]]) } } },
  });
  const slot = document.createElement('div');
  slot.className = 'sc-plugin-overrides-slot';
  document.body.append(vueApp, slot);
  const workflows = { first: workflow(), second: workflow() };
  let current = workflows.first;
  const relations = new WorkflowRelations({
    inventory: () => ({
      nodes: [],
      fields: members.map((contract) => ({ contract, read: () => 42, write: () => undefined })),
    }),
    load: () => copy(current.state),
    save: (next) => {
      current.state = copy(next);
    },
    transaction: (operation) => {
      const open = current;
      open.undo.push(copy(open.state));
      operation();
      open.dirty = true;
    },
    refresh: () => undefined,
  });
  const errors = jest.fn();
  const toolbar = new GlobalOverrideToolbar(
    document,
    relations,
    errors,
    new NativeRelationWidgetRenderer(document, errors),
    new NativeOverrideToolbarHost(document),
    {
      read: () => ({ docked: false, floating: null, anchor: null }),
      write: jest.fn(),
      readCollapsed: () => false,
      writeCollapsed: jest.fn(),
    },
    'plugin',
  );
  /** The seed mode control Comfy stores for the field mounted now. */
  const modeControl = (): string => {
    const root = toolbar.element.querySelector<HTMLElement>('.sc-override-control');
    const props = readNativeWidgetMount(root!)?.vnode.props as UnknownRecord | undefined;
    const control = store.getWidgetRenderState(String(props?.widgetId))?.control;
    if (typeof control !== 'string') throw new Error('The seed field stored no mode control.');
    return control;
  };
  /** Replace the presented workflow the way the relation host does around Comfy's configure. */
  const replaceWorkflow = (): void => {
    toolbar.retireWorkflowControls();
    relations.invalidate();
    current = workflows.second;
    relations.reconcile();
    toolbar.reconcile();
  };
  relations.reconcile();
  toolbar.reconcile();
  return { store, toolbar, relations, workflows, errors, modeControl, replaceWorkflow };
}

test('a mode choice settled after the workflow is replaced edits neither workflow', async () => {
  const { store, toolbar, relations, workflows, errors, modeControl, replaceWorkflow } = setup();
  await settle();
  const firstControl = modeControl();
  // The field's own callbacks, as ComfyUI's mounted component holds them.
  const firstMount = readNativeWidgetMount(
    toolbar.element.querySelector<HTMLElement>('.sc-override-control')!,
  );
  const heldValue = (firstMount?.vnode.props as UnknownRecord | undefined)?.['onUpdate:modelValue'];
  const heldMode = firstMount?.seed?.writeMode;
  if (typeof heldValue !== 'function' || !heldMode)
    throw new Error('The field exposed no callbacks.');

  // The user picks a mode in the first workflow; Comfy holds the action's after-hook.
  store.setValue(firstControl, 'randomize');
  replaceWorkflow();
  await settle();
  const secondControl = modeControl();
  // Both workflows as they stand once the second is presented, before the held choice settles.
  const saved = copy(workflows);
  store.release();
  heldValue(7);
  heldMode('increment');

  expect(workflows).toEqual(saved);
  expect(relations.snapshot().groups.map((group) => group.seedMode)).toEqual(['fixed']);
  expect(errors).not.toHaveBeenCalled();

  // A fresh choice in the mounted field reaches the second workflow once, as one undo step.
  store.setValue(secondControl, 'increment');
  store.release();
  expect(workflows.first).toEqual(saved.first);
  expect(workflows.second.state.overrides.seed?.seedMode).toBe('increment');
  expect(workflows.second.undo).toEqual([saved.second.state]);
  expect(workflows.second.dirty).toBe(true);
  expect(relations.snapshot().groups.map((group) => group.seedMode)).toEqual(['increment']);

  // Undo restores exactly the state the workflow was saved with.
  workflows.second.state = workflows.second.undo.pop()!;
  expect(workflows.second.state).toEqual(saved.second.state);
  expect(errors).not.toHaveBeenCalled();
  toolbar.dispose();
  expect(store.listeners.size).toBe(0);
});
