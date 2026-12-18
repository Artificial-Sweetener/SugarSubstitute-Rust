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
/** Decide once what makes a library large, for every search path that treats large ones apart. */

/**
 * The row count from which a library is large. A large library is never given an in-memory
 * substring index, whose postings grow with every row, and its host may shortlist matches for it.
 */
export const LARGE_LIBRARY_ROWS = 4096;

/** Whether a library of this many rows is searched as a large one. */
export function isLargeLibrary(rows: number): boolean {
  return rows >= LARGE_LIBRARY_ROWS;
}
