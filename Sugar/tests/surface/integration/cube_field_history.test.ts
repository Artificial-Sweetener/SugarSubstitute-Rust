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
/** Prove that an edit of any field inside a closed Cube is one undo step of its workflow. */
import { expect, jest, test } from '@jest/globals';
import { comfyModelFieldOwner } from '../../../frontend/comfyui/ui/model_library/ComfyModelFieldOwner.js';
import { ModelPickerSession } from '../../../frontend/comfyui/ui/model_library/ModelPickerSession.js';
import type { ModelPickerBinding } from '../../../frontend/comfyui/ui/model_library/ModelPickerBinding.js';
import { PromptWidgetBinding } from '../../../frontend/comfyui/ui/prompt_editor/PromptWidgetBinding.js';
import { readNativeSeedControl } from '../../../frontend/comfyui/ui/surface/appearance/ComfyNativeSeedControl.js';
import { ComfyCanvasHistoryAdapter } from '../../../frontend/comfyui/ui/surface/ComfyCanvasHistoryAdapter.js';
import { nativeAdvancedInputControl } from '../../../frontend/comfyui/ui/surface/NativeAdvancedInputControl.js';
import { NativeStoredFieldEdits } from '../../../frontend/comfyui/ui/surface/NativeStoredFieldEdits.js';
import { projectNativeWidgetEdits } from '../../../frontend/comfyui/ui/surface/NativeProjectedWidgetEdits.js';
import { isRecord } from '../../../frontend/comfyui/ui/types/common.js';
import type { ComfyNode, ComfyWidget } from '../../../frontend/comfyui/ui/types/graph.js';
import { ComfyWorkflowChangeTracker } from '../../../frontend/comfyui/ui/workflow/infrastructure/ComfyWorkflowChangeTracker.js';

interface HistoryCanvas {
  onBeforeChange?(graph: unknown): void;
  onAfterChange?(graph: unknown): void;
}

/** ComfyUI's graph tells the canvases showing it about a change, and nobody while it shows on none. */
class HostGraph {
  list_of_graphcanvas: HistoryCanvas[] | null = null;
  _nodes: unknown[] = [];
  readonly rootGraph: HostGraph;

  constructor(
    readonly id: string,
    root?: HostGraph,
  ) {
    this.rootGraph = root ?? this;
  }

  beforeChange(): void {
    for (const canvas of this.list_of_graphcanvas ?? []) canvas.onBeforeChange?.(this);
  }

  afterChange(): void {
    for (const canvas of this.list_of_graphcanvas ?? []) canvas.onAfterChange?.(this);
  }

  setDirtyCanvas(): void {}
}

/** Build a workflow with one Cube holding a sampler, and ComfyUI's tracker for it. */
function workflow() {
  const root = new HostGraph('root');
  const inner = new HostGraph('inside', root);
  const mode: ComfyWidget = {
    name: 'control_after_generate',
    type: 'combo',
    value: 'randomize',
    options: { values: ['fixed', 'increment', 'decrement', 'randomize'] },
  };
  const widgets = {
    prompt: { name: 'text', type: 'customtext', value: 'a cat' },
    steps: { name: 'steps', type: 'number', value: 20 },
    seed: { name: 'seed', type: 'number', value: 1, linkedWidgets: [mode] },
    model: { name: 'ckpt_name', type: 'combo', value: 'one', options: { values: ['one', 'two'] } },
    detail: { name: 'eta', type: 'number', value: 0, options: { advanced: true } },
    mode,
  } satisfies Record<string, ComfyWidget>;
  const node = {
    id: 7,
    type: 'KSampler',
    graph: inner,
    widgets: Object.values(widgets),
    size: [200, 100],
  };
  inner._nodes.push(node);
  root._nodes.push({ id: 1, graph: root, subgraph: inner, isSubgraphNode: () => true });
  const saved = () =>
    JSON.stringify([Object.values(widgets).map((widget) => widget.value), 'showAdvanced' in node]);
  const undo: string[] = [];
  let depth = 0;
  let current = saved();
  const tracker = {
    _restoringState: false,
    beforeChange: () => void depth++,
    afterChange: () => {
      if (--depth || saved() === current) return;
      undo.push(current);
      current = saved();
    },
  };
  const canvas = {};
  root.list_of_graphcanvas = [canvas];
  const app = {
    canvas,
    graph: root,
    rootGraph: root,
    extensionManager: { workflow: { activeWorkflow: { changeTracker: tracker } } },
  };
  const errors = jest.fn();
  const adapter = new ComfyCanvasHistoryAdapter(
    app,
    document,
    () => undefined,
    new ComfyWorkflowChangeTracker(app, window, errors),
  );
  adapter.install();
  return {
    app,
    canvas,
    inner,
    node: node as unknown as ComfyNode,
    widgets,
    undo,
    tracked: () => current === saved(),
    settled: () => depth === 0 && errors.mock.calls.length === 0,
    dispose: () => adapter.dispose(),
  };
}

type Workflow = ReturnType<typeof workflow>;

/** Record the workflow the way ComfyUI's own controls do, and count every step anyone opens. */
function captureStep(host: Workflow) {
  const root = host.app.rootGraph;
  const opened = jest.spyOn(root, 'beforeChange');
  return {
    record: () => {
      root.beforeChange();
      root.afterChange();
    },
    opened: () => opened.mock.calls.length,
  };
}

/** The user's edits of a card's fields, each through the owner the card uses. */
const edits: Record<string, (host: Workflow) => void> = {
  'typing in a prompt': ({ node, widgets }) => {
    const editor = new PromptWidgetBinding(document, node, widgets.prompt, () => {});
    editor.commit('a cat, a hat');
    editor.dispose();
  },
  'a number': ({ node, widgets }) => {
    const fields = projectNativeWidgetEdits(node, [{ ...widgets.steps }], () => true);
    const field: unknown = Array.isArray(fields) ? fields[0] : null;
    if (!isRecord(field) || typeof field.callback !== 'function') throw new Error('No field');
    field.callback(30);
  },
  'a number in a field drawn from the store': ({ node, widgets }) => {
    const card = document.createElement('div');
    const field = card.appendChild(document.createElement('input'));
    const edits = new NativeStoredFieldEdits(card, [node], () => true, null);
    // ComfyUI writes its store on the key and tells nobody.
    field.addEventListener('keyup', () => void (widgets.steps.value = 30));
    field.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }));
    edits.dispose();
  },
  'choosing a model': ({ app }) => {
    const binding: ModelPickerBinding = {
      label: 'ckpt_name',
      kind: 'checkpoints',
      anchor: document.createElement('div'),
      inputName: 'ckpt_name',
      nodeLocator: 'inside:7',
      options: [],
      readValue: () => '',
      writeValue: () => undefined,
      disabled: () => false,
      subscribe: () => () => undefined,
    };
    const owner = comfyModelFieldOwner(app, document.createElement('div'), binding);
    new ModelPickerSession(document, owner.receiver, owner.edit).select('two');
  },
  'a seed mode': ({ node }) => {
    readNativeSeedControl(node, 'seed')!.writeMode('fixed');
  },
  'opening the advanced fields': ({ node }) => {
    nativeAdvancedInputControl(node, () => undefined)!.setShown(true);
  },
};

test.each(Object.keys(edits))(
  '%s inside a closed Cube is one undo step of the workflow',
  (name) => {
    const host = workflow();
    edits[name]!(host);
    expect(host.tracked()).toBe(true);
    expect(host.undo).toHaveLength(1);
    expect(host.settled()).toBe(true);
    host.dispose();
  },
);

test.each(Object.keys(edits))(
  '%s inside an opened Cube is one undo step of the workflow',
  (name) => {
    const host = workflow();
    // Opening the Cube shows its graph on the same canvas; the workflow's root keeps the canvas too.
    host.inner.list_of_graphcanvas = [host.canvas];
    edits[name]!(host);
    expect(host.tracked()).toBe(true);
    expect(host.undo).toHaveLength(1);
    expect(host.settled()).toBe(true);
    host.dispose();
  },
);

test('a dragged number is recorded once, when the drag ends, and a prompt editor records itself', () => {
  const host = workflow();
  const card = document.createElement('div');
  const slider = card.appendChild(document.createElement('input'));
  slider.type = 'range';
  const prompt = card.appendChild(document.createElement('div'));
  prompt.dataset.scPromptEditor = '';
  const edits = new NativeStoredFieldEdits(card, [host.node], () => true, null);
  const say = (target: HTMLElement, type: string) =>
    target.dispatchEvent(new Event(type, { bubbles: true }));

  for (const value of [21, 22, 23]) {
    host.widgets.steps.value = value;
    say(slider, 'input');
  }
  expect(host.undo).toHaveLength(0);
  say(slider, 'change');
  expect(host.undo).toHaveLength(1);

  host.widgets.prompt.value = 'a dog';
  say(prompt, 'input');
  expect(host.undo).toHaveLength(1);
  edits.dispose();
  say(slider, 'change');
  expect(host.undo).toHaveLength(1);
  host.dispose();
});

test('a card whose fields call back on their own is left alone', () => {
  const host = workflow();
  const card = document.createElement('div');
  const field = card.appendChild(document.createElement('input'));
  const edits = new NativeStoredFieldEdits(card, [host.node], () => false, null);
  host.widgets.steps.value = 30;
  field.dispatchEvent(new Event('change', { bubbles: true }));
  expect(host.undo).toHaveLength(0);
  edits.dispose();
  host.dispose();
});

test('an edit ComfyUI recorded itself gets no second step from the card', () => {
  const host = workflow();
  const card = document.createElement('div');
  const field = card.appendChild(document.createElement('input'));
  const listeners = new Set<() => void>();
  const edits = new NativeStoredFieldEdits(card, [host.node], () => true, {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  const history = captureStep(host);

  // A dropdown's list is outside the card: ComfyUI writes the value, records it and says so.
  host.widgets.model.value = 'two';
  history.record();
  for (const listener of listeners) listener();
  field.dispatchEvent(new Event('click', { bubbles: true }));
  expect(history.opened()).toBe(1);

  host.widgets.steps.value = 30;
  field.dispatchEvent(new Event('change', { bubbles: true }));
  expect(history.opened()).toBe(2);
  edits.dispose();
  expect(listeners.size).toBe(0);
  host.dispose();
});
