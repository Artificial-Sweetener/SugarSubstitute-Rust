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
/** Describe existing field owners without coupling dimension commands to native controls or a renderer. */
import type { CanvasDimensionLimits } from '../../../../../integrations/contracts/CanvasProtocol.generated.js';

export interface DimensionField {
  read(): unknown;
  write(value: number): unknown;
  disabled(): boolean;
  limits?(): CanvasDimensionLimits;
  targets?(): readonly DimensionFieldTarget[];
}
export interface DimensionFieldTarget {
  readonly nodeId: string;
  readonly inputName: string;
}
export interface DimensionEdit {
  current?(): boolean;
  edit?(write: () => void): void;
}
export interface DimensionBinding extends DimensionEdit {
  readonly width: DimensionField;
  readonly height: DimensionField;
}

/** Require two editable controls on the same active workflow when an action actually runs. */
export function availableDimensionPair(binding: DimensionBinding): boolean {
  return binding.current?.() !== false && !binding.width.disabled() && !binding.height.disabled();
}

/** Restore attempted writes in reverse order if either native field rejects the pair. */
export function applyDimensionPair(
  binding: DimensionBinding,
  target: 'swap' | { width: number; height: number },
): boolean {
  if (!availableDimensionPair(binding)) return false;
  const beforeWidth = binding.width.read();
  const beforeHeight = binding.height.read();
  if (typeof beforeWidth !== 'number' || typeof beforeHeight !== 'number') return false;
  const width = target === 'swap' ? beforeHeight : target.width;
  const height = target === 'swap' ? beforeWidth : target.height;
  const attempted: { field: DimensionField; original: number }[] = [];
  const rejected = new Error('The native dimension fields refused this change.');
  function apply(field: DimensionField, original: number, next: number) {
    if (original === next) return;
    if (!availableDimensionPair(binding)) throw rejected;
    attempted.push({ field, original });
    if (field.write(next) === false) {
      attempted.pop();
      throw rejected;
    }
  }
  if (beforeWidth === width && beforeHeight === height) return true;
  let committed = false;
  const update = () => {
    try {
      apply(binding.width, beforeWidth, width);
      apply(binding.height, beforeHeight, height);
      committed = true;
    } catch (error: unknown) {
      const failures: unknown[] = [];
      for (const { field, original } of attempted.reverse()) {
        try {
          if (field.write(original) === false)
            failures.push(new Error('The native field refused restoration.'));
        } catch (failure: unknown) {
          failures.push(failure);
        }
      }
      if (failures.length)
        throw new AggregateError(
          [error, ...failures],
          'Could not restore the original dimensions.',
          {
            cause: error,
          },
        );
      if (error === rejected) return;
      throw error;
    }
  };
  if (binding.edit) binding.edit(update);
  else update();
  return committed;
}
