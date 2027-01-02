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
/** Translate queue observations into validated accepted submission identities. */

import { acceptedComfyPromptId } from '../../core/ComfyQueuedPrompts.js';
import { isRecord } from '../../types/common.js';
import { promptId, type PromptId } from '../domain/ExecutionIdentity.js';
import type {
  WorkflowSubmissionContext,
  WorkflowOrderedSubmission,
  WorkflowSubmissionRefusal,
} from '../domain/WorkflowSubmission.js';
import type { WorkflowSubmissionContexts } from '../application/WorkflowSubmissionContexts.js';
import type { PromptQueueObservation, PromptQueueObserver } from './ObservedPrompt.js';
import { decodeComfyPromptSources } from './ComfyPromptSourceDecoder.js';
import { decodeComfySubmittedSeeds } from './ComfySubmittedSeeds.js';
import type { WorkflowSeedHistory } from '../application/WorkflowSeedHistory.js';
import type { WorkflowCanvasPreparation } from '../domain/WorkflowPreparation.js';

export interface ComfyPromptSubmissionObserverOptions {
  readonly contexts: WorkflowSubmissionContexts;
  readonly logger: Pick<Console, 'error' | 'warn'>;
  readonly seeds?: WorkflowSeedHistory;
  submitting(context: WorkflowSubmissionContext): WorkflowOrderedSubmission;
  accepted(context: WorkflowOrderedSubmission, id: PromptId): void;
  rejected?(context: WorkflowOrderedSubmission, reason: WorkflowSubmissionRefusal): void;
}

/** Resolve only observed or explicitly associated prompts and contain diagnostic failures in the bridge. */
export class ComfyPromptSubmissionObserver implements PromptQueueObserver {
  readonly logger: Pick<Console, 'error' | 'warn'>;

  /** Bind typed association publication rather than introducing a second queue interceptor. */
  constructor(private readonly options: ComfyPromptSubmissionObserverOptions) {
    this.logger = options.logger;
  }

  /** Capture immutable entry-time ownership before preparation or transformation can await. */
  capture(payload: unknown): PromptQueueObservation | null {
    if (!isRecord(payload)) return null;
    const captured = this.options.contexts.read(payload);
    if (!captured) return null;
    const submission = this.options.submitting(captured);
    let context = submission;
    let preparedPayload: unknown = payload;
    let canvasPreparation: WorkflowCanvasPreparation | undefined;
    let active = true;
    return {
      prepared: (prepared, canvas) => {
        if (!active) return;
        preparedPayload = prepared;
        canvasPreparation = canvas;
        const sources = decodeComfyPromptSources(prepared, captured.sources);
        if (sources.length) context = Object.freeze({ ...submission, sources });
      },
      accepted: (response) => {
        if (!active) return;
        active = false;
        const id = acceptedComfyPromptId(response);
        if (id === null) {
          this.options.rejected?.(submission, 'failed');
          this.logger.warn(
            'SugarCubes cannot associate a queue response without a valid prompt ID.',
            {
              sessionId: context.session.sessionId,
            },
          );
          return;
        }
        const executionSources = isRecord(response)
          ? decodeComfyPromptSources({ output: response.execution_prompt }, context.sources)
          : [];
        if (executionSources.length)
          context = Object.freeze({ ...submission, sources: executionSources });
        const prompt =
          isRecord(response) && Object.hasOwn(response, 'execution_prompt')
            ? response.execution_prompt
            : isRecord(preparedPayload)
              ? preparedPayload.output
              : null;
        if (canvasPreparation) {
          try {
            context = Object.freeze({
              ...context,
              canvasReturns: canvasPreparation.resolve(prompt),
            });
          } catch (error: unknown) {
            this.logger.error('SugarCubes cannot resolve captured inpaint placement.', {
              error,
              promptId: id,
            });
            context = Object.freeze({
              ...context,
              canvasReturns: context.sources.map((source) => ({
                kind: 'unavailable' as const,
                executionPath: source.executionPath,
                message: 'The inpaint output has no verified captured placement.',
              })),
            });
          }
        }
        this.options.seeds?.record(
          context.session,
          context.order,
          decodeComfySubmittedSeeds(prompt),
        );
        this.options.accepted(context, promptId(id));
      },
      rejected: () => {
        if (active) this.options.rejected?.(submission, 'failed');
        active = false;
      },
      cancelled: () => {
        if (active) this.options.rejected?.(submission, 'cancelled');
        active = false;
      },
    };
  }
}
