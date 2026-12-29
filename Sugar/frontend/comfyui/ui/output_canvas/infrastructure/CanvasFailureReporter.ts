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
/** Decide where a failure of the output canvas is told. */

import { CanvasPaneFailure } from '../domain/CanvasPaneFailure.js';

/** Record what the pane already states; hand everything else to `notify` for the user to see. */
export function canvasFailureReporter(
  logger: Pick<Console, 'error'>,
  notify: (error: unknown) => void,
): (error: unknown) => void {
  return (error) => {
    if (error instanceof CanvasPaneFailure)
      logger.error('SugarCubes output canvas could not show its picture', { error });
    else notify(error);
  };
}
