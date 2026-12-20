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
/** Release temporary native presentation changes even when another release fails. */

/** Unwind each change once and keep native failures in their original order. */
export function restoreNativePresentation(
  undo: readonly (() => void)[],
  prior: readonly unknown[] = [],
): void {
  const failures = [...prior];
  for (const release of [...undo].reverse()) {
    try {
      release();
    } catch (error: unknown) {
      failures.push(error);
    }
  }
  if (failures.length === prior.length) return;
  if (failures.length > 1)
    throw new AggregateError(failures, 'Native presentation could not be fully restored.');
  throw failures[0];
}
