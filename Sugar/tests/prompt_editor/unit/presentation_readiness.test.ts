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
/** Prove a presentation waits only for the prompt components it renders. */
import { expect, jest, test } from '@jest/globals';
import type { ComfyNode, ComfyWidget } from '../../../frontend/comfyui/ui/types/graph.js';
import type { PromptEditorSurface } from '../../../frontend/comfyui/ui/prompt_editor/PromptEditorSurface.js';
import { AppearanceState } from '../../../frontend/comfyui/ui/surface/appearance/AppearanceState.js';

const editors: ControlledPromptEditor[] = [];

/** Stand in for the bundled engine with a presentation the test publishes explicitly. */
class ControlledPromptEditor {
  readonly element: HTMLDivElement;
  readonly #presented: Promise<void>;
  present: () => void = () => undefined;

  /** Place the component where the host asks, as the bundled engine does. */
  constructor(document: Document, options: { place(element: HTMLElement): void }) {
    this.element = document.createElement('div');
    this.#presented = new Promise((resolve) => {
      this.present = resolve;
    });
    options.place(this.element);
    editors.push(this);
  }

  /** Keep the component beside the textarea the host presents it over. */
  attach(textarea: HTMLTextAreaElement): void {
    textarea.before(this.element);
  }

  /** Accept the node title. */
  setLabel(_label: string): void {}

  /** Accept host value refreshes. */
  refresh(): void {}

  /** Accept catalog publication. */
  setLoraCatalog(): void {}

  /** Complete only once the test publishes this component's layout. */
  whenPresented(): Promise<void> {
    return this.#presented;
  }

  /** Release the component. */
  dispose(): void {
    this.element.remove();
  }
}

jest.unstable_mockModule(
  '../../../frontend/comfyui/ui/prompt_editor/runtime/SugarPromptRuntime.js',
  () => ({ SugarPromptEditor: ControlledPromptEditor, promptTagsPrepared: async () => undefined }),
);
const { CubePromptEditorHost } = await import(
  '../../../frontend/comfyui/ui/prompt_editor/CubePromptEditorHost.js'
);

/** Create a host bound to an inert catalog so only presentation readiness is exercised. */
function promptHost(): InstanceType<typeof CubePromptEditorHost> {
  return new CubePromptEditorHost(
    document,
    {
      load: () => new Promise(() => undefined),
      watch: () => () => undefined,
      prioritize: async () => undefined,
    },
    (error) => {
      throw error;
    },
    new AppearanceState(),
  );
}

/** Mount one prompt field inside `parent` through the renderer-facing surface contract. */
function mountPrompt(
  host: InstanceType<typeof CubePromptEditorHost>,
  graph: { _nodes: ComfyNode[] },
  id: number,
  parent: HTMLElement,
): void {
  const widget: ComfyWidget = { name: 'text', value: `prompt ${String(id)}` };
  const node: ComfyNode = { id, graph, widgets: [widget] };
  graph._nodes.push(node);
  const textarea = document.createElement('textarea');
  parent.append(textarea);
  const surface: PromptEditorSurface = {
    node,
    widget,
    textarea,
    geometryChanged: () => undefined,
    hostReadOnly: () => false,
  };
  host.mount(surface);
}

/** Let dynamic editor construction settle. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
}

/** Give an element the geometry of a rendered box; jsdom lays nothing out. */
function rendered(element: HTMLElement): void {
  const box = element.getBoundingClientRect();
  element.getClientRects = () => [box] as unknown as DOMRectList;
}

test('completes once rendered prompts present, without waiting on a prompt its card does not render', async () => {
  const host = promptHost();
  host.setup();
  try {
    const root = document.createElement('section');
    const shown = document.createElement('div');
    // A card whose fields follow a linked node keeps its prompt mounted but never lays it out.
    const linked = document.createElement('div');
    root.append(shown, linked);
    document.body.append(root);
    const graph = { _nodes: [] as ComfyNode[] };
    mountPrompt(host, graph, 1, shown);
    mountPrompt(host, graph, 2, linked);
    await settle();
    const [shownEditor, linkedEditor] = editors;
    if (!shownEditor || !linkedEditor) throw new Error('Both prompt components must construct.');
    rendered(shownEditor.element);

    let complete = false;
    const ready = host.ready(root).then(() => {
      complete = true;
    });
    await settle();
    expect(complete).toBe(false);

    shownEditor.present();
    await ready;
    expect(complete).toBe(true);
  } finally {
    host.dispose();
    document.body.replaceChildren();
    editors.length = 0;
  }
});
