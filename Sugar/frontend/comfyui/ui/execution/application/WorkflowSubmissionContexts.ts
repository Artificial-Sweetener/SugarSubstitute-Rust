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
/** Associate exact constructed objects with immutable entry-time workflow ownership. */

import { isRecord } from '../../types/common.js';
import type { WorkflowSessionContext } from '../domain/WorkflowSession.js';
import type { WorkflowSubmissionContext } from '../domain/WorkflowSubmission.js';
import { freezeWorkflowSubmissionContext } from '../domain/WorkflowSubmission.js';
import type { WorkflowOutputSource } from '../domain/WorkflowOutput.js';
import type { WorkflowSceneMember } from '../domain/WorkflowScene.js';

/** Comfy can rebuild the queue envelope while retaining both serialized objects by reference. */
function promptPair(prompt: object) {
  if (!isRecord(prompt)) return null;
  const { workflow, output } = prompt;
  return isRecord(workflow) && isRecord(output) ? { workflow, output } : null;
}

/** Retain lightweight associations weakly so batch reuse requires neither guessing nor a strong cache. */
export class WorkflowSubmissionContexts {
  #contexts = new WeakMap<object, WorkflowSubmissionContext>();

  #pairs = new WeakMap<object, WeakMap<object, WorkflowSubmissionContext | null>>();

  /** Bind the original result object without adding fields to persisted workflow data. */
  associate(
    prompt: object,
    session: WorkflowSessionContext,
    sources: readonly WorkflowOutputSource[],
    graphRevision?: number,
  ): void {
    const context = freezeWorkflowSubmissionContext({
      session,
      sources,
      ...(graphRevision !== undefined ? { graphRevision } : {}),
    });
    this.#contexts.set(prompt, context);
    const pair = promptPair(prompt);
    if (!pair) return;
    let outputs = this.#pairs.get(pair.workflow);
    if (!outputs) {
      outputs = new WeakMap();
      this.#pairs.set(pair.workflow, outputs);
    }
    // A reused pair no longer distinguishes submissions. Only the exact envelopes remain safe.
    outputs.set(pair.output, outputs.has(pair.output) ? null : context);
  }

  /** Give one scene's prompt the original prompt's ownership, qualified by its scene. */
  associateScene(prompt: object, original: object, scene: WorkflowSceneMember): void {
    const context = this.read(original);
    if (context) this.#contexts.set(prompt, freezeWorkflowSubmissionContext({ ...context, scene }));
  }

  /** Prefer the constructed prompt or scene, then a unique pair of original workflow and output objects. */
  read(prompt: object): WorkflowSubmissionContext | null {
    const exact = this.#contexts.get(prompt);
    if (exact) return exact;
    const pair = promptPair(prompt);
    return pair ? (this.#pairs.get(pair.workflow)?.get(pair.output) ?? null) : null;
  }

  /** Retire every association when the owning integration lifetime ends. */
  dispose(): void {
    this.#contexts = new WeakMap();
    this.#pairs = new WeakMap();
  }
}
