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
/** One native completion lifetime prepares cached prompt semantics and routes keys through CodeMirror state. */
import { Prec, Transaction, type Extension } from '@codemirror/state';
import { keymap, type EditorView } from '@codemirror/view';
import {
  completionSession,
  selectCompletion,
  selectedCompletion,
  requestCompletionAcceptance,
} from './completion-session.js';
import { acceptCompletionOption } from './prompt-completion-acceptance.js';
import { completionGhostProjection } from './completion-ghost.js';
import { completionTooltips } from './completion-tooltip.js';
import { modelCompletionNeighbor } from './model-completion-tooltip.js';
import type { ModelCompletionArrow } from './model-completion-popup.js';
import { completionPreparation, dismissCompletion } from './completion-preparation.js';
/** Tab is the only key that accepts a suggestion; every other key stays ordinary text input. */
function acceptSelected(view: EditorView): boolean {
  const session = view.state.field(completionSession);
  if (!selectedCompletion(view.state) || !session) return false;
  if (acceptCompletionOption(view, session.result, session.selected, 'keyboard')) return true;
  if (session.phase === 'refreshing') {
    view.dispatch({
      effects: requestCompletionAcceptance.of({
        result: session.result,
        index: session.selected,
        activation: 'keyboard',
      }),
      annotations: Transaction.addToHistory.of(false),
    });
    return true;
  }
  return false;
}
/** Word rows wrap through the list; the source caret never moves. */
function moveWordSelection(view: EditorView, delta: number): boolean {
  const session = view.state.field(completionSession);
  if (!session || session.result.surface !== 'words') return false;
  const count = session.result.options.length;
  view.dispatch({
    effects: selectCompletion.of({
      result: session.result,
      index: (session.selected + delta + count) % count,
    }),
    annotations: Transaction.addToHistory.of(false),
  });
  return true;
}
/** Model candidates move across the host gallery's own rows; the source caret never moves. */
function moveModelSelection(view: EditorView, key: ModelCompletionArrow): boolean {
  const session = view.state.field(completionSession);
  if (!session || session.result.surface !== 'models') return false;
  const index = modelCompletionNeighbor(view, session.selected, key);
  // The key belongs to the gallery even before it has mounted.
  if (index !== null && index !== session.selected && session.result.options[index])
    view.dispatch({
      effects: selectCompletion.of({ result: session.result, index }),
      annotations: Transaction.addToHistory.of(false),
    });
  return true;
}
/** Native document/caret navigation continues after dismissing suggestions. */
function dismissAndNavigate(view: EditorView): boolean {
  dismissCompletion(view);
  return false;
}
/** Refresh the LoRA query without editing source or changing selection. */
export function refreshModelCompletions(view: EditorView, requested: boolean): void {
  view.plugin(completionPreparation)?.refreshModels(requested);
}
/** One native state/session projects every prompt suggestion kind through supported CodeMirror extensions. */
export const promptCompletions: Extension = [
  completionSession,
  completionPreparation,
  completionTooltips,
  completionGhostProjection,
  Prec.highest(
    keymap.of([
      {
        key: 'ArrowDown',
        run: (view) =>
          moveModelSelection(view, 'ArrowDown') ||
          moveWordSelection(view, 1) ||
          dismissAndNavigate(view),
      },
      {
        key: 'ArrowUp',
        run: (view) =>
          moveModelSelection(view, 'ArrowUp') ||
          moveWordSelection(view, -1) ||
          dismissAndNavigate(view),
      },
      {
        key: 'ArrowLeft',
        run: (view) => moveModelSelection(view, 'ArrowLeft') || dismissAndNavigate(view),
      },
      {
        key: 'ArrowRight',
        run: (view) => moveModelSelection(view, 'ArrowRight') || dismissAndNavigate(view),
      },
      { key: 'Tab', run: acceptSelected },
      { key: 'Escape', run: dismissCompletion },
      ...['Home', 'End', 'Enter'].map((key) => ({
        key,
        run: dismissAndNavigate,
      })),
    ]),
  ),
];
