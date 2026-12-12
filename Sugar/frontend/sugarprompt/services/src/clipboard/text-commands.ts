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
/** Decide text command availability without accessing source text or asking for clipboard permission. */

/** Commands understood by both editing adapters. */
export type TextMenuAction = 'copy' | 'cut' | 'paste' | 'undo' | 'redo' | 'select-all';

/** Each enabled leaf belongs to exactly one prepared native text-menu target. */
export type TextMenuItem =
  | {
      readonly kind: 'text';
      readonly action: TextMenuAction;
      readonly label: string;
      readonly shortcut: string;
    }
  | {
      readonly kind: 'disabled';
      readonly label: string;
      readonly title: string;
      readonly shortcut: string;
    }
  | { readonly kind: 'separator' };

/** Each native editing adapter reports only its capabilities. */
export interface TextCommandState {
  readonly prompt: boolean;
  readonly composing: boolean;
  readonly private: boolean;
  readonly selected: boolean;
  readonly editable: boolean;
  readonly hasText: boolean;
  readonly undo: boolean;
  readonly redo: boolean;
  readonly clipboard: { readonly readable: boolean; readonly writable: boolean };
}

/** Present the same six commands to both editors. */
export function textCommands(state: TextCommandState): readonly TextMenuItem[] {
  const items: TextMenuItem[] = [];
  const { selected, editable, clipboard } = state;
  const locked = state.prompt ? 'This prompt is read-only.' : 'This field is read-only.';
  /** Keep disabled explanations literal and avoid authorizing a disabled command leaf. */
  function row(
    action: TextMenuAction,
    label: string,
    shortcut: string,
    enabled: boolean,
    reason: string,
  ): void {
    items.push(
      enabled && !state.composing
        ? { kind: 'text', action, label, shortcut }
        : {
            kind: 'disabled',
            label,
            shortcut,
            title: state.composing ? 'Finish composing text first.' : reason,
          },
    );
  }
  // Undo and Redo are always listed, as in every text field's edit menu.
  row('undo', 'Undo', 'Control+Z', editable && state.undo, !editable ? locked : 'Nothing to undo.');
  row('redo', 'Redo', 'Control+Y', editable && state.redo, !editable ? locked : 'Nothing to redo.');
  items.push({ kind: 'separator' });
  const canCopy = selected && !state.private && clipboard.writable;
  const copyReason = !selected
    ? state.prompt
      ? 'Select source text first.'
      : 'Select text first.'
    : state.private
      ? 'Password text stays private.'
      : 'Clipboard writing is unavailable.';
  row('cut', 'Cut', 'Control+X', editable && canCopy, editable ? copyReason : locked);
  row('copy', 'Copy', 'Control+C', canCopy, copyReason);
  row(
    'paste',
    'Paste',
    'Control+V',
    editable && clipboard.readable,
    !editable ? locked : 'Clipboard reading is unavailable.',
  );
  row(
    'select-all',
    'Select all',
    'Control+A',
    state.hasText,
    state.prompt ? 'This prompt is empty.' : 'This field is empty.',
  );
  return Object.freeze(items);
}
