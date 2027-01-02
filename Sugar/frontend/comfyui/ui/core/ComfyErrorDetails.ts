//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026 - 2027  Artificial Sweetener and contributors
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
/** Read diagnostics shared by native workflow errors and individual scene details. */
import { isRecord, type UnknownRecord } from '../types/common.js';

/** Graph-aware hosts retain separate diagnostics for each workflow, including background tabs. */
export function comfySubmissionErrors(store: UnknownRecord, graph?: unknown) {
  if (graph === undefined) return { prompt: store.lastPromptError, nodes: store.lastNodeErrors };
  if (
    typeof graph !== 'string' ||
    !graph ||
    typeof store.promptErrorFor !== 'function' ||
    typeof store.nodeErrorsFor !== 'function'
  )
    return null;
  return {
    prompt: store.promptErrorFor(graph) as unknown,
    nodes: store.nodeErrorsFor(graph) as unknown,
  };
}

/** Display only diagnostic fields. Execution inputs can include the entire workflow. */
function diagnostic(value: unknown): string[] {
  if (!isRecord(value)) return [];
  const lines: string[] = [];
  if (typeof value.prompt_id === 'string') lines.push('Job ' + value.prompt_id);
  if (typeof value.node_id === 'string' || typeof value.node_id === 'number')
    lines.push('Node ' + String(value.node_id));
  for (const item of [
    value.node_type,
    value.exception_type,
    value.exception_message,
    value.message,
    value.details,
  ]) {
    if (typeof item === 'string' && item.trim()) lines.push(item);
  }
  lines.push(...comfyTraceback(value));
  return lines;
}

/** Accept only traceback lines, never arbitrary objects in a host event. */
export function comfyTraceback(value: unknown): string[] {
  return isRecord(value) && Array.isArray(value.traceback)
    ? value.traceback.filter((line: unknown): line is string => typeof line === 'string')
    : [];
}

/** Capture the same active run as the host overlay, including submission validation errors. */
export function comfyErrorDetails(execution: unknown, prompt: unknown, nodes: unknown): string[] {
  const lines = [...diagnostic(execution), ...diagnostic(prompt)];
  if (isRecord(nodes)) {
    for (const [id, node] of Object.entries(nodes)) {
      if (!isRecord(node) || !Array.isArray(node.errors)) continue;
      const details = node.errors.flatMap(diagnostic);
      if (details.length) lines.push('Node ' + id, ...details);
    }
  }
  return lines;
}
