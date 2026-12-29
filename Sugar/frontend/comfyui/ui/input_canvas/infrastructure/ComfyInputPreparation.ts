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
/** Adapt outgoing workflows to the single shared full-resolution source capture use case. */
import {
  preparedSourceFile,
  type InputSourcePreparation,
  type PreparedInputSources,
} from '../application/InputSourcePreparation.js';
import type { CanvasSourceEntry } from '../application/CanvasSourceCapture.js';
import type { ComfyInputSourceDefaults } from './ComfyInputSourceDefaults.js';
import type { ComfyInputLoaders } from './ComfyInputLoaders.js';
import { inputWorkflowProjection, type InputWorkflowTarget } from './InputWorkflowProjection.js';
import type { ComfyInputReturnPreparation } from './ComfyInputReturnPreparation.js';
import type {
  WorkflowCanvasPreparation,
  WorkflowPromptPreparation,
} from '../../execution/domain/WorkflowPreparation.js';
import type { ComfyMaskInputPreparation, PreparedMaskInputs } from './ComfyMaskInputPreparation.js';
import type { PreparedInputPromptClient } from './PreparedInputPromptClient.js';
import { isRecord } from '../../types/common.js';

/** The input files and return placement of one set of authored sources. */
interface PreparedInputs {
  readonly sources: PreparedInputSources;
  readonly masks: PreparedMaskInputs;
  readonly canvas: WorkflowCanvasPreparation | undefined;
}

/** What the prompts of one submission share. */
interface SubmissionInputs {
  /** The mask loaders paired with image loaders when the submission began. */
  readonly pairs: ReadonlyMap<string, string>;
  /** Inputs already captured, by the authored sources they came from. */
  readonly prepared: Map<string, Promise<PreparedInputs>>;
}

/**
 * Prepare detached execution inputs and immutable return placement for both queue routes.
 *
 * The scenes of one submission read the same images and masks. Each distinct set is captured and
 * uploaded once for all of them, so every scene runs on the pixels of the moment it was pressed.
 */
export class ComfyInputPreparation {
  readonly #submissions = new WeakMap<object, SubmissionInputs>();

  /** Share the exact catalog and capture owner used by masonry bindings. */
  constructor(
    private readonly loaders: ComfyInputLoaders,
    private readonly sources: InputSourcePreparation,
    private readonly defaults: ComfyInputSourceDefaults,
    private readonly returns: ComfyInputReturnPreparation,
    private readonly maskInputs: ComfyMaskInputPreparation,
    private readonly promptInputs: Pick<PreparedInputPromptClient, 'prepare'>,
  ) {}

  /** Prepare a prompt ComfyUI runs as it stands: every replacement is applied to it. */
  async preparePrompt(
    payload: unknown,
    submission: object = {},
  ): Promise<WorkflowPromptPreparation> {
    const { preparedInputs, ...run } = await this.prepare(payload, submission);
    if (!preparedInputs || !isRecord(run.payload)) return run;
    const output = await this.promptInputs.prepare(run.payload.output, preparedInputs);
    return { ...run, payload: { ...run.payload, output } };
  }

  /**
   * Write the captured files into a workflow and its prompt, and name the loader outputs to replace
   * where the run's own prompt is built. Entry identity, order and channel are pinned before any
   * asynchronous native capture or upload.
   */
  async prepare(payload: unknown, submission: object = {}): Promise<WorkflowPromptPreparation> {
    const shared = this.#shared(submission);
    const projection = await inputWorkflowProjection(
      payload,
      this.loaders,
      (properties, loader, files) => this.defaults.resolve(properties, loader, files),
    );
    if (!projection.targets.length) return { payload };
    const authored = JSON.stringify(projection.targets);
    const existing = shared.prepared.get(authored);
    const preparing = existing ?? this.#capture(projection.targets, shared.pairs);
    if (!existing) shared.prepared.set(authored, preparing);
    const { sources, masks, canvas } = await preparing;
    for (const target of projection.targets)
      target.apply(
        target.binding.entries.map((entry) => {
          return (
            masks.sourceFiles.get(target.key) ?? preparedSourceFile(target.key, entry, sources)
          );
        }),
      );
    return {
      payload: projection.payload,
      ...(canvas ? { canvas } : {}),
      ...(masks.replacements.length ? { preparedInputs: masks.replacements } : {}),
    };
  }

  /** Read the loader pairs at the submission's first prompt and keep them for the rest. */
  #shared(submission: object): SubmissionInputs {
    const existing = this.#submissions.get(submission);
    if (existing) return existing;
    const shared = { pairs: this.maskInputs.pairs(), prepared: new Map() };
    this.#submissions.set(submission, shared);
    return shared;
  }

  /** Capture and upload what the targets' sources hold now. */
  async #capture(
    targets: readonly InputWorkflowTarget[],
    pairs: ReadonlyMap<string, string>,
  ): Promise<PreparedInputs> {
    const entries: CanvasSourceEntry[] = targets.flatMap((target) =>
      target.binding.entries.flatMap((entry) =>
        entry.source.kind === 'canvas'
          ? [
              {
                key: JSON.stringify([target.key, entry.id]),
                source: entry.source,
                representation:
                  target.loader.kind === 'image' ? ('image' as const) : ('raw' as const),
              },
            ]
          : [],
      ),
    );
    const ports = this.loaders.assetPorts();
    const origin = await this.returns.origin(targets);
    const sources = await this.sources.prepare(entries);
    const masks = await this.maskInputs.prepare(
      targets,
      sources,
      pairs,
      ports,
      origin?.document ?? null,
    );
    const canvas = await this.returns.prepare(targets, sources, ports, origin, masks.returnInputs);
    return { sources, masks, canvas };
  }
}
