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
/** Read the current scalar or ordered file selection from a native loader widget. */
import { findComfyNodeWidget } from '../../graph/ComfyNodeWidgets.js';
import type { ComfyNode } from '../../types/graph.js';
import type { InputLoader } from '../domain/InputLoader.js';

/** Validate dynamic native file values before they enter binding policy. */
export function currentLoaderFiles(node: ComfyNode, loader: InputLoader): readonly string[] {
  const value = findComfyNodeWidget(node, loader.field)?.value;
  if (value === undefined || value === null || value === '') return [];
  if (typeof value === 'string') return [value];
  if (!Array.isArray(value) || value.some((file: unknown) => typeof file !== 'string'))
    throw new Error('A source loader must choose a file or an ordered file list.');
  return value.filter((file): file is string => typeof file === 'string' && Boolean(file));
}
