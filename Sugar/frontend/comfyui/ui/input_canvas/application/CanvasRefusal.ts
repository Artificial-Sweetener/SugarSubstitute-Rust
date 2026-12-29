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
/** Decide which refusals of a workflow's input canvas commands are errors. */
import type { CanvasWorkflowResult } from '../../../../../integrations/contracts/CanvasProtocol.generated.js';
import { WORKFLOW_SURFACE_COPY } from './WorkflowSurfaceCopy.js';

/** The canvas's answer to a command it did not carry out. */
export type CanvasRefusal = Extract<CanvasWorkflowResult, { kind: 'failure' }>;

/**
 * The error behind a refused command, or null when there is none.
 *
 * A cancelled command was withdrawn. An unavailable canvas is away: its host has none to ask
 * while ComfyUI is stopped or restarting. The canvas announces its return, provisioning then
 * sends its whole plan again, and the shown surface and the mask appearance follow that plan.
 */
export function canvasRefusalError({ status, message }: CanvasRefusal): Error | null {
  if (status === 'cancelled' || status === 'unavailable') return null;
  return new Error(message || WORKFLOW_SURFACE_COPY.surfaceSyncFailed);
}
