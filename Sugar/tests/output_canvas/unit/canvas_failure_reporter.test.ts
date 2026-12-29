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
/** Prove that a picture the pane explains itself never raises a notice as well. */

import { expect, jest, test } from '@jest/globals';
import { CanvasPaneFailure } from '../../../frontend/comfyui/ui/output_canvas/domain/CanvasPaneFailure.js';
import { CanvasPreparationUnavailable } from '../../../frontend/comfyui/ui/output_canvas/domain/CanvasPreparation.js';
import { canvasFailureReporter } from '../../../frontend/comfyui/ui/output_canvas/infrastructure/CanvasFailureReporter.js';

test.each([
  new CanvasPaneFailure(new Error('The managed output file is missing.')),
  new CanvasPreparationUnavailable('The native canvas is unavailable.'),
])('$name is recorded without a notice', (failure) => {
  const error = jest.fn();
  const notify = jest.fn();
  canvasFailureReporter({ error }, notify)(failure);
  expect(notify).not.toHaveBeenCalled();
  expect(error).toHaveBeenCalledWith(expect.any(String), { error: failure });
});

test('a failure the pane says nothing about is still told', () => {
  const error = jest.fn();
  const notify = jest.fn();
  const failure = new Error('The canvas workspace could not open.');
  canvasFailureReporter({ error }, notify)(failure);
  expect(notify).toHaveBeenCalledWith(failure);
  expect(error).not.toHaveBeenCalled();
});

test('keeps the original failure as the cause under its own message', () => {
  const cause = new Error('Image decode failed.');
  const failure = new CanvasPaneFailure(cause);
  expect(failure.message).toBe('Image decode failed.');
  expect(failure.cause).toBe(cause);
});
