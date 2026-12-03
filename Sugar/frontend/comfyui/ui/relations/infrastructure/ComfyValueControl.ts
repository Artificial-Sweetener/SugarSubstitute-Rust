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
/** Reach ComfyUI's own rule for the next value of a controlled number. */
import { isRecord } from '../../types/common.js';
import type { SeedStep } from '../domain/SharedSeedAdvancement.js';

/**
 * Return ComfyUI's randomize, increment and decrement as one step function.
 *
 * ComfyUI publishes the function its "control after generate" widgets use. A shared seed has no
 * such widget, so it calls the same function with the shared range. A host that no longer
 * publishes that function still publishes the builder of those widgets, and a control widget
 * built for the shared range takes the same step.
 */
export function comfyValueControl(host: unknown = globalThis): SeedStep {
  return (domain, current, mode) => {
    const published = isRecord(host) && isRecord(host.comfyAPI) ? host.comfyAPI : null;
    const target = {
      type: 'number',
      value: current,
      options: { min: domain.minimum, max: domain.maximum, step2: domain.step },
    };
    const api = published?.valueControl;
    const compute = isRecord(api) ? api.computeNextControlledValue : null;
    const next: unknown =
      typeof compute === 'function'
        ? compute.call(api, target, mode)
        : stepThroughControlWidget(published?.widgets, { ...target, name: 'seed' }, mode);
    return typeof next === 'number' && Number.isFinite(next) ? next : current;
  };
}

/** Take one step with a control widget ComfyUI builds for a number that belongs to no node. */
function stepThroughControlWidget(
  widgets: unknown,
  target: Record<string, unknown>,
  mode: string,
): unknown {
  const build = isRecord(widgets) ? widgets.addValueControlWidgets : null;
  if (typeof build !== 'function') throw new Error('ComfyUI value control is unavailable.');
  const carrier = {
    id: -1,
    inputs: [],
    addWidget: (
      type: string,
      name: string,
      value: unknown,
      callback: unknown,
      options: unknown,
    ) => ({
      type,
      name,
      value,
      callback,
      options,
    }),
  };
  const built: unknown = build.call(widgets, carrier, target, mode);
  const control: unknown = Array.isArray(built) ? built[0] : null;
  if (!isRecord(control)) throw new Error('ComfyUI value control is unavailable.');
  control.value = mode;
  target.linkedWidgets = [control];
  // ComfyUI steps a controlled value either before or after a queue, by its own setting; one
  // queue between two preparations takes exactly one step under both.
  for (const phase of ['beforeQueued', 'afterQueued', 'beforeQueued'] as const) {
    const run = control[phase];
    if (typeof run === 'function') run.call(control);
  }
  return target.value;
}
