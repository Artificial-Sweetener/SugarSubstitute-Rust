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
/** Access the definitions envelope in a serialized Comfy workflow. */
import { isRecord, type UnknownRecord } from '../types/common.js';

/** A cached envelope is used when snapshotting widgets or copying sibling metadata. */
function capturedEnvelope(workflow: UnknownRecord): UnknownRecord {
  return isRecord(workflow.definitions) ? workflow.definitions : {};
}

/** Prepare and inspect the saved definitions in place, retaining empty arrays and their entries. */
export function serializedWorkflowSubgraphs(workflow: unknown): unknown {
  return isRecord(workflow) && isRecord(workflow.definitions)
    ? workflow.definitions.subgraphs
    : undefined;
}

/** Capture the current envelope once when inspecting externally carried image metadata. */
export function imageWorkflowSubgraphs(workflow: UnknownRecord | null): unknown {
  const envelope = workflow?.definitions;
  return isRecord(envelope) ? envelope.subgraphs : null;
}

/** Execution indexes validate then consume the current array on distinct workflow reads. */
export function executionWorkflowSubgraphs(
  workflow: UnknownRecord,
  acceptsEnvelope: (value: unknown) => value is UnknownRecord = isRecord,
): unknown[] {
  return acceptsEnvelope(workflow.definitions) && Array.isArray(workflow.definitions.subgraphs)
    ? workflow.definitions.subgraphs
    : [];
}

/** The widget snapshotter holds the checked envelope while accessing its current array. */
export function widgetSnapshotSubgraphs(workflow: UnknownRecord): unknown[] {
  const envelope = capturedEnvelope(workflow);
  return Array.isArray(envelope.subgraphs) ? envelope.subgraphs : [];
}

/** A legacy migration or payload merge may receive a workflow without a definitions envelope. */
export function declaredWorkflowSubgraphs(workflow: UnknownRecord): unknown {
  return capturedEnvelope(workflow).subgraphs;
}

/** Preserve sibling metadata on a detached workflow before collecting the live definitions. */
export function replaceWorkflowSubgraphs(workflow: UnknownRecord, collect: () => unknown[]): void {
  const envelope = { ...capturedEnvelope(workflow) };
  envelope.subgraphs = collect();
  workflow.definitions = envelope;
}
