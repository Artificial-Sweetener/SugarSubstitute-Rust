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
/** Build canonical workflow requests for authoritative SugarCubes execution. */

import { requireComfyGraphSerializer } from '../../graph/ComfyGraphSerialization.js';
import { isCubeKind } from '../CubeKind.js';
import { enrichWorkflowPayload } from '../../graph/WorkflowPayloadBuilder.js';
import { ComfyApiRequests } from '../../core/ComfyApiRequests.js';
import { isRecord } from '../../types/common.js';
import type { ComfyGraph, ComfyHostApi } from '../../types/graph.js';
import type { CubeStackView } from '../chain/CubeStackView.js';
import { CubeExecutionApiClient } from './CubeExecutionApiClient.js';
import type { ComfyPromptAnswer } from '../../core/ComfyPromptConfirmation.js';
import type { ComfyPromptQueueOptions } from '../../execution/infrastructure/ComfyPromptQueueBridge.js';
import type { WorkflowPromptPreparation } from '../../execution/domain/WorkflowPreparation.js';

/** One run of the workflow as it stood when captured, sent whenever its turn comes. */
export interface CapturedCubeRun {
  readonly preparation: WorkflowPromptPreparation;
  send(position: number, id?: string): Promise<ComfyPromptAnswer>;
}

/** One queued prompt and the serialized workflow it was built from, saying the same texts. */
export interface SettledCubeRun {
  readonly payload: unknown;
  readonly workflow: unknown;
}

/** The live workflow and the stack the page showed with it. */
interface CapturedPage {
  readonly stack: CubeStackView;
  readonly workflow: unknown;
}

export interface CubeDirectExecutionServiceOptions {
  prepareInputs?(payload: unknown, submission?: object): Promise<WorkflowPromptPreparation>;
  /** Settle the texts of one queued prompt, in the prompt and in its serialized workflow. */
  settleTexts?(payload: unknown, workflow: unknown): Promise<SettledCubeRun>;
  client: CubeExecutionApiClient;
  hostApi?: ComfyHostApi;
  logger?: Pick<Console, 'debug'>;
  getGraph(): ComfyGraph | null | undefined;
  /** The stack the page shows: its order and proximity links; null without Cubes. */
  getStack(): CubeStackView | null;
}

export interface CreateCubeDirectExecutionOptions {
  prepareInputs?(payload: unknown, submission?: object): Promise<WorkflowPromptPreparation>;
  /** Settle the texts of one queued prompt, in the prompt and in its serialized workflow. */
  settleTexts?(payload: unknown, workflow: unknown): Promise<SettledCubeRun>;
  api: unknown;
  logger?: Pick<Console, 'debug'>;
  getGraph(): ComfyGraph | null | undefined;
  /** The stack the page shows: its order and proximity links; null without Cubes. */
  getStack(): CubeStackView | null;
}

/** Own browser-side request projection without interpreting Cube graph semantics. */
export class CubeDirectExecutionService {
  /** What each submission runs; its scenes differ only in their prompt texts. */
  readonly #pages = new WeakMap<object, CapturedPage>();

  constructor(private readonly options: CubeDirectExecutionServiceOptions) {}

  /** Return whether a queue payload belongs to native SugarCubes execution. */
  owns(payload: unknown): boolean {
    if (!isRecord(payload) || !isRecord(payload.workflow)) return false;
    if (isRecord(payload.extra_data) && isRecord(payload.extra_data.substitute)) return false;
    const nodes = payload.workflow.nodes;
    return Array.isArray(nodes) && nodes.some(isPersistedCubeNode);
  }

  /**
   * Take one run from the live workflow and complete it. Everything the page can change is read
   * before the first await; the prompts of one submission share one reading of the workflow.
   */
  async capture(
    comfyPayload: unknown,
    queueOptions: ComfyPromptQueueOptions = {},
    submission: object = {},
  ): Promise<CapturedCubeRun> {
    const { stack, workflow: serialized } = this.#page(submission);
    const settled = this.options.settleTexts
      ? await this.options.settleTexts(comfyPayload, serialized)
      : { payload: comfyPayload, workflow: serialized };
    const payload = isRecord(settled.payload) ? settled.payload : {};
    const run = {
      workflow: settled.workflow,
      ...(isRecord(payload.output) ? { output: payload.output } : {}),
    };
    const preparation = this.options.prepareInputs
      ? await this.options.prepareInputs(run, submission)
      : { payload: run };
    const prepared = preparation.payload;
    if (!isRecord(prepared) || !isRecord(prepared.workflow))
      throw new Error('Canvas input preparation returned an invalid workflow.');
    const workflow = prepared.workflow;
    const prompt = isRecord(prepared.output) ? prepared.output : undefined;
    return {
      // Observers follow what the Cubes execute, which the reply names, not ComfyUI's prompt.
      preparation: { ...preparation, payload: { workflow } },
      send: (position, id) =>
        this.#send(
          position,
          workflow,
          prompt,
          stack,
          payload,
          queueOptions,
          preparation.preparedInputs,
          id,
        ),
    };
  }

  /** Read the live workflow and its stack once per submission. */
  #page(submission: object): CapturedPage {
    const existing = this.#pages.get(submission);
    if (existing) return existing;
    const graph = this.options.getGraph();
    if (!graph) throw new TypeError('The active Comfy graph is unavailable.');
    const serialize = requireComfyGraphSerializer(graph);
    // Serializing can settle the proximity links on show, so the stack is read before it.
    const stack = this.options.getStack() ?? { order: [], proximity_connections: [] };
    const page = { stack, workflow: enrichWorkflowPayload(serialize(), graph) };
    this.#pages.set(submission, page);
    return page;
  }

  /** Hand one captured run to SugarCubes at its place in the queue. */
  async #send(
    position: number,
    workflow: Record<string, unknown>,
    prompt: Record<string, unknown> | undefined,
    stack: CubeStackView,
    payload: Record<string, unknown>,
    queueOptions: ComfyPromptQueueOptions,
    preparedInputs: WorkflowPromptPreparation['preparedInputs'],
    id: string | undefined,
  ): Promise<ComfyPromptAnswer> {
    const extraData = buildExtraData(workflow, payload, queueOptions, this.options.hostApi);
    // Output saving numbers images by the stack the page shows.
    extraData.sugarcubes_stack = stack;
    const clientId = readString(this.options.hostApi?.clientId) || readString(payload.client_id);
    const explicitNumber = position !== 0 && position !== -1 ? position : null;
    this.options.logger?.debug('SugarCubes sent the stack with a direct run.', {
      cubes: stack.order.length,
      proximityConnections: stack.proximity_connections.length,
    });
    return await this.options.client.queue({
      ...(preparedInputs?.length ? { prepared_inputs: preparedInputs } : {}),
      schema_version: 1,
      workflow,
      ...(prompt ? { prompt } : {}),
      proximity_connections: [...stack.proximity_connections],
      queue: {
        ...(id ? { prompt_id: id } : {}),
        client_id: clientId || null,
        front: position === -1,
        number: explicitNumber,
        partial_execution_targets: readStringArray(
          queueOptions.partialExecutionTargets ?? payload.partial_execution_targets,
        ),
        atomic: true,
      },
      optimization: {
        enabled: true,
        bypass_empty_lazy_lora: true,
        intern_pure_values: true,
        intern_resource_streams: true,
      },
      extra_data: extraData,
    });
  }
}

/** Compose direct execution without expanding the root UI composition owner. */
export function createCubeDirectExecution(
  options: CreateCubeDirectExecutionOptions,
): CubeDirectExecutionService {
  return new CubeDirectExecutionService({
    client: new CubeExecutionApiClient({ api: new ComfyApiRequests(options.api) }),
    hostApi: options.api as ComfyHostApi,
    ...(options.logger ? { logger: options.logger } : {}),
    getGraph: options.getGraph,
    getStack: options.getStack,
    ...(options.prepareInputs ? { prepareInputs: options.prepareInputs } : {}),
    ...(options.settleTexts ? { settleTexts: options.settleTexts } : {}),
  });
}

/** Preserve native Comfy history and sensitive metadata for direct queueing. */
function buildExtraData(
  workflow: unknown,
  payload: Record<string, unknown>,
  queueOptions: ComfyPromptQueueOptions,
  hostApi: ComfyHostApi | undefined,
): Record<string, unknown> {
  const result = isRecord(payload.extra_data) ? { ...payload.extra_data } : {};
  result.comfy_usage_source = 'comfyui-frontend';
  result.extra_pnginfo = { workflow };
  copyNonEmptyString(result, 'auth_token_comfy_org', hostApi?.authToken);
  copyNonEmptyString(result, 'api_key_comfy_org', hostApi?.apiKey);
  const previewMethod = readString(queueOptions.previewMethod);
  if (previewMethod && previewMethod !== 'default') result.preview_method = previewMethod;
  return result;
}

/** Copy one secret-bearing Comfy value only when the host supplied text. */
function copyNonEmptyString(target: Record<string, unknown>, key: string, value: unknown): void {
  const normalized = readString(value);
  if (normalized) target[key] = normalized;
}

/** Identify a durable native Cube marker without resolving its definition. */
function isPersistedCubeNode(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.properties)) return false;
  return isCubeKind(value.properties.sugarcubes_kind);
}

/** Normalize an optional external string list. */
function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

/** Read one non-empty external string. */
function readString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}
