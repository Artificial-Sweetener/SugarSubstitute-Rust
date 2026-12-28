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
/** Report one queued prompt's outcome without letting a reporting failure stop the prompt. */
import type {
  WorkflowCanvasPreparation,
  WorkflowPromptPreparation,
} from '../domain/WorkflowPreparation.js';

/** Describe one captured submission without sharing mutable context between queue requests. */
export interface PromptQueueObservation {
  prepared(payload: unknown, canvas?: WorkflowCanvasPreparation): void;
  accepted(response: unknown): void;
  rejected(error: unknown): void;
  /** The prompt was never sent: its press was stopped, or a prompt before it was refused. */
  cancelled(): void;
}

export interface PromptQueueObserver {
  readonly logger: Pick<Console, 'error'>;
  capture(payload: unknown): PromptQueueObservation | null;
}

/** Follow one prompt from its hand-over to exactly one outcome. */
export class ObservedPrompt {
  #observation: PromptQueueObservation | null = null;

  /** Capture before anything can await. */
  constructor(
    private readonly observer: PromptQueueObserver | undefined,
    payload: unknown,
  ) {
    this.#contain('capture', () => {
      this.#observation = observer?.capture(payload) ?? null;
    });
  }

  /** Name what is about to be sent; a prompt that cannot be described is followed no further. */
  prepared({ payload, canvas }: WorkflowPromptPreparation): void {
    if (!this.#contain('prepared', () => this.#observation?.prepared(payload, canvas)))
      this.cancelled();
  }

  accepted(response: unknown): void {
    this.#settle('accepted', (observation) => observation.accepted(response));
  }

  rejected(error: unknown): void {
    this.#settle('rejected', (observation) => observation.rejected(error));
  }

  cancelled(): void {
    this.#settle('cancelled', (observation) => observation.cancelled());
  }

  /** Report the first outcome alone. */
  #settle(stage: string, report: (observation: PromptQueueObservation) => void): void {
    const observation = this.#observation;
    this.#observation = null;
    if (observation) this.#contain(stage, () => report(observation));
  }

  /** Log a reporting failure with its stage and carry on. */
  #contain(stage: string, report: () => void): boolean {
    try {
      report();
      return true;
    } catch (error: unknown) {
      this.observer?.logger.error('SugarCubes prompt submission observation failed.', {
        stage,
        error,
      });
      return false;
    }
  }
}
