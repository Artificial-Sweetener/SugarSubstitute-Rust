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
/** Install one stable SugarCubes boundary around Comfy's prompt queue. */
import { SceneReceipts } from './SceneReceipts.js';
import type {
  WorkflowPromptPreparation,
  WorkflowExecutionRoute,
} from '../domain/WorkflowPreparation.js';
import { ComfyQueuePresses } from './ComfyQueuePresses.js';
import { ObservedPrompt, type PromptQueueObserver } from './ObservedPrompt.js';

export interface ComfyPromptQueueOptions {
  partialExecutionTargets?: unknown;
  previewMethod?: unknown;
}

type QueuePrompt = (
  position: number,
  payload: unknown,
  options?: ComfyPromptQueueOptions,
) => Promise<unknown>;

type ClearItems = (type: string) => unknown;

export interface ComfyPromptQueueApi {
  queuePrompt?: QueuePrompt;
  /** ComfyUI's own command drops its waiting jobs through this method. */
  clearItems?: ClearItems;
}

export type ComfyPromptSubmission = (payload: unknown) => Promise<unknown>;

/** The prompt identifies the run even if preparation stopped before any job was attempted. */
export interface SceneSubmissionFailure {
  readonly confirmed: number;
  readonly total: number;
  readonly cause: unknown;
  readonly payload: unknown;
  readonly attempted: boolean;
}

/** One queued prompt, complete and independent of the live workflow. */
export interface CapturedPrompt {
  readonly preparation: WorkflowPromptPreparation;
  send(position: number, submit: ComfyPromptSubmission): Promise<unknown>;
}

/**
 * Prepare relations and seeds once. Captures in the same submission share their input pixels.
 */
export interface ComfyPromptQueueBridgeOptions {
  api: ComfyPromptQueueApi;
  /** The presses of ComfyUI's Run that hand these prompts over. */
  presses?: ComfyQueuePresses;
  preflight?(): void;
  prepare?(payload: unknown, route: WorkflowExecutionRoute): unknown;
  /** Complete a prompt ComfyUI queues itself. The live workflow is read before the first await. */
  transform(payload: unknown, submission: object): Promise<WorkflowPromptPreparation>;
  /** Complete a prompt SugarCubes runs. The live workflow is read before the first await. */
  captureDirect?(
    payload: unknown,
    options: ComfyPromptQueueOptions | undefined,
    submission: object,
  ): Promise<CapturedPrompt>;
  shouldExecuteDirect?(payload: unknown): boolean;
  /** Return the prompts to queue in place of one, such as one per prompt scene, or null. */
  expand?(payload: unknown, original: unknown): readonly unknown[] | null;
  /** Verify the host can execute a scene group serially before the first send. */
  checkScenes?(): Promise<void>;
  /** Name a native scene before its request leaves the page so a lost reply is recoverable. */
  submitScene?(payload: unknown, submit: ComfyPromptSubmission): Promise<unknown>;
  sceneFailure?(failure: SceneSubmissionFailure): void;
  observer?: PromptQueueObserver;
}

interface QueueInstallation {
  active: boolean;
  readonly original: QueuePrompt;
  readonly wrapper: QueuePrompt;
  readonly clear: { readonly original: ClearItems; readonly wrapper: ClearItems } | null;
  /** Prompts handed over whose outcome is not known yet. */
  readonly pending: Set<ObservedPrompt>;
  /** Prompts on their way to ComfyUI. */
  readonly sending: Set<Promise<unknown>>;
}

/** What ComfyUI's queue loop reads from a hand-over that put nothing in the queue. */
const nothingQueued = (): unknown => ({ node_errors: {} });

/**
 * Own the sole SugarCubes host queue interaction across workflow lifecycles.
 *
 * A prompt that becomes several, one per scene, is taken from the live workflow whole before the
 * first of them is sent. Whatever the page shows meanwhile, they are queued as pressed, in order.
 */
export class ComfyPromptQueueBridge {
  readonly #api: ComfyPromptQueueApi;
  readonly #presses: ComfyQueuePresses;
  readonly #preflight: () => void;
  readonly #transform: ComfyPromptQueueBridgeOptions['transform'];
  readonly #prepare: NonNullable<ComfyPromptQueueBridgeOptions['prepare']>;
  readonly #captureDirect: NonNullable<ComfyPromptQueueBridgeOptions['captureDirect']> | null;
  readonly #shouldExecuteDirect: (payload: unknown) => boolean;
  readonly #observer: PromptQueueObserver | undefined;
  readonly #expand: NonNullable<ComfyPromptQueueBridgeOptions['expand']>;
  readonly #checkScenes: ComfyPromptQueueBridgeOptions['checkScenes'];
  readonly #submitScene: ComfyPromptQueueBridgeOptions['submitScene'];
  readonly #sceneFailure: ComfyPromptQueueBridgeOptions['sceneFailure'];
  #installation: QueueInstallation | null = null;

  /** Bind one stable host API and one application-level prompt pipeline. */
  constructor(options: ComfyPromptQueueBridgeOptions) {
    this.#api = options.api;
    this.#presses = options.presses ?? new ComfyQueuePresses();
    this.#preflight = options.preflight ?? (() => undefined);
    this.#transform = options.transform;
    this.#prepare = options.prepare ?? ((payload) => payload);
    this.#captureDirect = options.captureDirect ?? null;
    this.#shouldExecuteDirect = options.shouldExecuteDirect ?? (() => true);
    this.#observer = options.observer;
    this.#expand = options.expand ?? (() => null);
    this.#checkScenes = options.checkScenes;
    this.#submitScene = options.submitScene;
    this.#sceneFailure = options.sceneFailure;
  }

  /** Install the bridge exactly once. */
  install(): void {
    if (this.#installation) return;
    const original = this.#api.queuePrompt;
    if (!original) throw new TypeError('Comfy queuePrompt is unavailable.');
    const clear = this.#api.clearItems;
    const installation: QueueInstallation = {
      active: true,
      original,
      wrapper: async (position, payload, options) =>
        installation.active
          ? await this.#queue(installation, position, payload, options)
          : await original.call(this.#api, position, payload, options),
      clear: clear
        ? {
            original: clear,
            wrapper: async (type) => {
              if (installation.active && type === 'queue') await this.stopSending();
              return await clear.call(this.#api, type);
            },
          }
        : null,
      pending: new Set(),
      sending: new Set(),
    };
    this.#api.queuePrompt = installation.wrapper;
    if (installation.clear) this.#api.clearItems = installation.clear.wrapper;
    this.#presses.install();
    this.#installation = installation;
  }

  /**
   * Drop every prompt the presses made so far have not sent yet. Settles once none is on its way to
   * ComfyUI, so a caller that empties the queue next leaves nothing of those presses behind.
   */
  async stopSending(): Promise<void> {
    this.#presses.stop();
    await Promise.allSettled([...(this.#installation?.sending ?? [])]);
  }

  /** Restore the host queue only while this bridge remains its current owner. */
  dispose(): void {
    const installation = this.#installation;
    if (!installation) return;
    installation.active = false;
    if (this.#api.queuePrompt === installation.wrapper)
      this.#api.queuePrompt = installation.original;
    if (installation.clear && this.#api.clearItems === installation.clear.wrapper)
      this.#api.clearItems = installation.clear.original;
    this.#presses.dispose();
    for (const prompt of installation.pending) prompt.cancelled();
    installation.pending.clear();
    this.#installation = null;
  }

  /** Queue what one hand-over from ComfyUI stands for, and answer with the last reply. */
  async #queue(
    installation: QueueInstallation,
    position: number,
    payload: unknown,
    options: ComfyPromptQueueOptions | undefined,
  ): Promise<unknown> {
    const stopped = this.#presses.watch();
    if (stopped()) return nothingQueued();
    const direct =
      this.#captureDirect && this.#shouldExecuteDirect(payload) ? this.#captureDirect : null;
    if (direct) this.#preflight();
    const submission = {};
    // Relations, seeds and graph serialization belong to the whole press, including linked fields.
    const prepared = this.#prepare(payload, direct ? 'cube' : 'native');
    const expanded = this.#expand(prepared, payload);
    const prompts = (expanded ?? [prepared]).map((prompt) => {
      const observed = new ObservedPrompt(this.#observer, expanded ? prompt : payload);
      installation.pending.add(observed);
      return { prompt, observed };
    });
    const unsent = new Set(prompts.map(({ observed }) => observed));
    const receipts = prompts.length > 1 ? new SceneReceipts(position, prompts.length) : null;
    try {
      const [captured] = await Promise.all([
        Promise.all(
          prompts.map(({ prompt }) =>
            this.#capture(prompt, options, submission, direct, expanded !== null),
          ),
        ),
        receipts ? this.#checkScenes?.() : undefined,
      ]);
      let reply = nothingQueued();
      for (const [index, { observed }] of prompts.entries()) {
        if (stopped()) break;
        const prompt = captured[index];
        if (!prompt) throw new Error('A scene was not prepared.');
        const place = receipts?.nextPosition() ?? position;
        unsent.delete(observed);
        observed.prepared(prompt.preparation);
        try {
          const sending = prompt.send(place, (outgoing) =>
            installation.original.call(this.#api, place, outgoing, options),
          );
          installation.sending.add(sending);
          try {
            reply = await sending;
          } finally {
            installation.sending.delete(sending);
          }
          receipts?.confirm(reply);
          observed.accepted(reply);
        } catch (error: unknown) {
          if (expanded && stopped()) observed.cancelled();
          else observed.rejected(error);
          throw error;
        }
      }
      return reply;
    } catch (error: unknown) {
      if (expanded && stopped()) return nothingQueued();
      const sent = prompts.length - unsent.size;
      if (!sent) for (const prompt of unsent) prompt.rejected(error);
      if (expanded) {
        const confirmed = receipts?.count ?? 0;
        this.#sceneFailure?.({
          confirmed,
          total: prompts.length,
          cause: error,
          payload: prompts[confirmed]?.prompt,
          attempted: sent > confirmed,
        });
      }
      throw error;
    } finally {
      for (const prompt of unsent) prompt.cancelled();
      for (const { observed } of prompts) installation.pending.delete(observed);
    }
  }

  /** Start each capture synchronously so a tab change cannot alter a later scene. */
  async #capture(
    payload: unknown,
    options: ComfyPromptQueueOptions | undefined,
    submission: object,
    direct: NonNullable<ComfyPromptQueueBridgeOptions['captureDirect']> | null,
    scene: boolean,
  ): Promise<CapturedPrompt> {
    if (direct) return await direct(payload, options, submission);
    const preparation = await this.#transform(payload, submission);
    return {
      preparation,
      send: (_position, submit) =>
        scene && this.#submitScene
          ? this.#submitScene(preparation.payload, submit)
          : submit(preparation.payload),
    };
  }
}
