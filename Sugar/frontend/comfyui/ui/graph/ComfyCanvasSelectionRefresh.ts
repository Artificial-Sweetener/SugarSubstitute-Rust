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
/** Notify the selection owner after native authoring restores a subgraph. */
export function refreshComfySelection(canvas: { updateSelectedItems?(): void }): void {
  canvas.updateSelectedItems?.();
}

/** Capture the optional canvas command with its receiver when the root runtime binds. */
export function bindComfySelectionRefresh(canvas: Record<string, unknown>): (() => void) | null {
  const update = canvas.updateSelectedItems;
  return typeof update === 'function'
    ? () => {
        Reflect.apply(update, canvas, []);
      }
    : null;
}
