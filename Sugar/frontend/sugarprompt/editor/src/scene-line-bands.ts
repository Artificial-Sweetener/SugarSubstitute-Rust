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
/** Scene band grouping delegates all heading recognition to the canonical Core SceneDocument. */
import { RangeSet, RangeValue } from '@codemirror/state';
import type { SceneDocument, SourceRange } from '../../core/src/index.js';
import { strip } from '../../core/src/prompt/text.js';
const empty: readonly SourceRange[] = Object.freeze([]);
/** Odd groups retain exact source UTF-16 operands; universal content consumes the first parity only when nonblank. */
export function prepareSceneBands(document: SceneDocument | null): readonly SourceRange[] {
  if (!document?.scenes.length) return empty;
  const first = strip(document.universalText) ? 1 : 0;
  return Object.freeze(
    document.scenes.flatMap((scene, index) =>
      (first + index) % 2
        ? [
            Object.freeze({
              from: scene.marker.titleRange.from,
              to: scene.contentRange.to,
            }),
          ]
        : [],
    ),
  );
}
/** Exclude edits at either boundary so replacing a scene cannot give its shading to unrelated text. */
class SceneBand extends RangeValue {
  override readonly startSide = 1;
  override readonly endSide = -1;
}
const fill = new SceneBand();
export type SceneBands = RangeSet<SceneBand>;

/** Index ordered scene ranges in the coordinate space of the consuming view. */
export function indexSceneBands(ranges: readonly SourceRange[]): SceneBands {
  return RangeSet.of(ranges.map(({ from, to }) => fill.range(from, to)));
}

/** Include internal empty lines in half-open bands, excluding a terminal empty line at EOF. */
export function sceneBandIntersectsLine(bands: SceneBands, from: number, to: number): boolean {
  let found = false;
  bands.between(from, to, (start, end) => {
    if (from < end && (from === to ? start <= from : start < to)) {
      found = true;
      return false;
    }
    return undefined;
  });
  return found;
}
