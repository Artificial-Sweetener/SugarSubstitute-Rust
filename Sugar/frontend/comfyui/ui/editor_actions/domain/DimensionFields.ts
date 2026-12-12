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
/** Recognize exact dimension families across editor actions and canvas sizing. */
export type DimensionSide = 'width' | 'height';
export interface DimensionPair {
  readonly stem: string;
  readonly width: string;
  readonly height: string;
}
/** Match exact width/height suffixes without joining unrelated source and target fields. */
export function inferDimensionPairs(names: readonly string[]): DimensionPair[] {
  const candidates = new Map<string, Partial<Record<DimensionSide, string>>>();
  for (const name of names) {
    const match = /^(?:(.+)_)?(width|height)$/.exec(name);
    if (!match) continue;
    const stem = match[1] ?? '';
    const side = match[2] === 'width' ? 'width' : 'height';
    const candidate = candidates.get(stem) ?? {};
    candidate[side] ??= name;
    candidates.set(stem, candidate);
  }
  return [...candidates].flatMap(([stem, pair]) =>
    pair.width && pair.height ? [{ stem, width: pair.width, height: pair.height }] : [],
  );
}
