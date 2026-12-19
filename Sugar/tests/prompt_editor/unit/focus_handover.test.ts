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
/** Prove the prompt editor takes over a native textarea a person is typing in without losing focus. */
import { expect, jest, test } from '@jest/globals';
import type { ComfyNode, ComfyWidget } from '../../../frontend/comfyui/ui/types/graph.js';
import type { PromptEditorSurface } from '../../../frontend/comfyui/ui/prompt_editor/PromptEditorSurface.js';
import { AppearanceState } from '../../../frontend/comfyui/ui/surface/appearance/AppearanceState.js';

/** What the textarea showed each time an editor was asked to take its focus. */
const handovers: { readonly textarea: HTMLTextAreaElement; readonly hidden: boolean }[] = [];

/** Stand in for the bundled engine; a focus handover is the observed behavior. */
class RecordedPromptEditor {
  readonly element = document.createElement('div');

  /** Accept the node title. */
  setLabel(_label: string): void {}

  /** Place the editor beside its native textarea. */
  attach(textarea: HTMLTextAreaElement): void {
    textarea.before(this.element);
  }

  /** Record the handover and whether the textarea was still shown when it happened. */
  takeFocusFrom(textarea: HTMLTextAreaElement): void {
    handovers.push({ textarea, hidden: textarea.hidden });
  }

  /** Accept host value refreshes. */
  refresh(): void {}

  /** Accept catalog publication. */
  setLoraCatalog(): void {}

  /** Report immediate presentation. */
  async whenPresented(): Promise<void> {}

  /** Release the native document. */
  dispose(): void {
    this.element.remove();
  }
}

jest.unstable_mockModule(
  '../../../frontend/comfyui/ui/prompt_editor/runtime/SugarPromptRuntime.js',
  () => ({ SugarPromptEditor: RecordedPromptEditor }),
);
const { CubePromptEditorHost } = await import(
  '../../../frontend/comfyui/ui/prompt_editor/CubePromptEditorHost.js'
);

/** Mount one prompt whose textarea a person may have focused before its editor exists. */
async function presentPrompt(focused: boolean): Promise<HTMLTextAreaElement> {
  const host = new CubePromptEditorHost(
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
  host.setup();
  const graph = { _nodes: [] as ComfyNode[] };
  const widget: ComfyWidget = { name: 'text', value: 'a prompt' };
  const node: ComfyNode = { id: 1, graph, widgets: [widget] };
  graph._nodes.push(node);
  const textarea = document.createElement('textarea');
  textarea.value = 'a prompt';
  document.body.append(textarea);
  if (focused) textarea.focus();
  const surface: PromptEditorSurface = {
    node,
    widget,
    textarea,
    geometryChanged: () => undefined,
    hostReadOnly: () => false,
  };
  host.mount(surface);
  for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setTimeout(resolve, 0));
  host.dispose();
  document.body.replaceChildren();
  return textarea;
}

test('an editor takes the focus of the textarea a person is typing in before hiding it', async () => {
  handovers.length = 0;
  const textarea = await presentPrompt(true);
  expect(handovers).toEqual([{ textarea, hidden: false }]);
});

test('an editor leaves focus alone when the textarea it replaces was not focused', async () => {
  handovers.length = 0;
  await presentPrompt(false);
  expect(handovers).toEqual([]);
});
