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
/** Translate ordered and restricted choices to and from Comfy's native widget options. */
import type { UnknownRecord } from '../types/common.js';

interface Choice {
  value: string;
  label: string;
  blockers: readonly string[];
}

/** Values are captured for this render. A retained label callback reads the caller's current choices. */
export function comfyChoiceOptions(readChoices: () => readonly Choice[]) {
  return {
    values: readChoices().map((choice) => choice.value),
    allowedValues: readChoices()
      .filter((choice) => !choice.blockers.length)
      .map((choice) => choice.value),
    getOptionLabel: (value: string) =>
      readChoices().find((choice) => choice.value === value)?.label ?? value,
  };
}

/** Release a retained native combo without replacing its reactive options. */
export function clearComfyChoiceOptions(options: UnknownRecord): void {
  options.values = [];
  options.allowedValues = [];
  delete options.getOptionLabel;
}

/** The model picker accepts only a native list of strings. */
export function hasComfyChoiceValues(
  options: UnknownRecord,
): options is UnknownRecord & { values: string[] } {
  return (
    Array.isArray(options.values) &&
    !options.values.some((value: unknown) => typeof value !== 'string')
  );
}

/** An absent restriction admits the original order. An invalid explicit restriction admits no choices. */
export function allowedComfyChoices(current: UnknownRecord): string[] {
  const values = hasComfyChoiceValues(current)
    ? current.values.filter((value: unknown): value is string => typeof value === 'string')
    : [];
  if (!Object.prototype.hasOwnProperty.call(current, 'allowedValues')) return values;
  const allowed: unknown = current.allowedValues;
  return Array.isArray(allowed) && allowed.every((value: unknown) => typeof value === 'string')
    ? values.filter((value) => allowed.includes(value))
    : [];
}

/** Call the native label provider with its options receiver and retain unknown values as labels. */
export function comfyChoiceLabel(current: UnknownRecord, value: string): string {
  const label: unknown =
    typeof current.getOptionLabel === 'function' ? current.getOptionLabel(value) : value;
  return typeof label === 'string' ? label : value;
}
