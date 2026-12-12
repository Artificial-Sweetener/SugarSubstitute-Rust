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
/** Standard text rows prepare native history and clipboard capabilities without reading system clipboard contents. */
import { type EditorSelection, type EditorState } from '@codemirror/state';
import { redoDepth, undoDepth } from '@codemirror/commands';
import type { EditorView } from '@codemirror/view';
import { editorFreshness, type EditorFreshness } from './freshness.js';
import { nativeClipboard, runEditCommand } from './native-clipboard.js';

import { textCommands, type TextMenuItem } from '../../services/src/clipboard/text-commands.js';
export type { TextMenuItem } from '../../services/src/clipboard/text-commands.js';

/** Source and directional native selection capture command authority; history is consumed through supported commands. */
export interface PreparedTextMenu {
  readonly freshness: EditorFreshness;
  readonly selection: EditorSelection;
  readonly items: readonly TextMenuItem[];
  readonly leaves: ReadonlySet<Extract<TextMenuItem, { kind: 'text' }>>;
}

/** Preparation consumes static native availability and state-owned history; permission prompts occur only after activation. */
export function prepareTextMenu(
  state: EditorState,
  clipboard: { readonly readable: boolean; readonly writable: boolean },
): PreparedTextMenu {
  const items = textCommands({
    prompt: true,
    selected: !state.selection.main.empty,
    editable: !state.readOnly,
    private: false,
    composing: false,
    hasText: state.doc.length > 0,
    clipboard,
    undo: undoDepth(state) > 0,
    redo: redoDepth(state) > 0,
  });
  return {
    freshness: state.field(editorFreshness),
    selection: state.selection,
    items,
    leaves: new Set(
      items.filter((item): item is Extract<TextMenuItem, { kind: 'text' }> => item.kind === 'text'),
    ),
  };
}

/** A changed source/context or directional selection retires all captured standard actions. */
export function currentTextMenu(state: EditorState, menu: PreparedTextMenu): boolean {
  return menu.freshness === state.field(editorFreshness) && menu.selection.eq(state.selection);
}

/** Deliberate activation delegates to supported native commands and the shared finite clipboard owner. */
export async function executeTextMenu(
  view: EditorView,
  menu: PreparedTextMenu,
  item: Extract<TextMenuItem, { kind: 'text' }>,
): Promise<void> {
  if (
    !menu.leaves.has(item) ||
    !currentTextMenu(view.state, menu) ||
    view.composing ||
    view.compositionStarted
  )
    return;
  if (item.action === 'select-all' || item.action === 'undo' || item.action === 'redo')
    runEditCommand(view, item.action);
  else await view.plugin(nativeClipboard)?.fromInteraction(item.action);
}
