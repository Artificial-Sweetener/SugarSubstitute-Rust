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
/** Resolve Comfy's raw and Pinia-exposed workflow tracker without caching host identity. */
import { isRecord, type UnknownRecord } from '../types/common.js';

interface ComfyTrackedWorkflow extends UnknownRecord {
  changeTracker?: unknown;
}

/** Keep the current tracker identity, including a primitive supplied by an incomplete host. */
export function comfyWorkflowTracker<T extends ComfyTrackedWorkflow>(
  workflow: T,
): T['changeTracker'] {
  return workflow.changeTracker;
}

/** Test the current native capability without consuming a second getter read. */
export function hasComfyWorkflowTracker(
  workflow: ComfyTrackedWorkflow,
): workflow is ComfyTrackedWorkflow & { changeTracker: UnknownRecord } {
  return isRecord(workflow.changeTracker);
}

/** Return the second getter value after validating the first, as the installed adapters do. */
export function checkedWorkflowTracker(
  workflow: UnknownRecord | null | undefined,
): UnknownRecord | null {
  return workflow && hasComfyWorkflowTracker(workflow) ? comfyWorkflowTracker(workflow) : null;
}
