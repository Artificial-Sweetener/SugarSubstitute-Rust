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
/** Map pending inline presentation while the next semantic projection is prepared. */
import type { ChangeSet } from '@codemirror/state';
import type { DecorationSet } from '@codemirror/view';

/**
 * Inclusive marks grow with typing at either edge. Mapping a replacement directly also
 * stretches every enclosed mark over the entire insertion, nesting them on every line.
 * Retire those marks in the original coordinates and let CodeMirror map the survivors.
 */
export function mapPendingDecorations(
  decorations: DecorationSet,
  changes: ChangeSet,
): DecorationSet {
  changes.iterChangedRanges((from, to) => {
    if (from === to) return;
    decorations = decorations.update({
      filterFrom: from,
      filterTo: to,
      filter: (start, end, decoration) =>
        start === end || start < from || end > to || !decoration.spec.inclusive,
    });
  });
  return decorations.map(changes);
}
