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
/** Queue one Comfy prompt per authored prompt scene through the existing submission ownership. */
import { randomUuid } from '../../core/RandomUuid.js';
import { comfyWidgetType } from '../../graph/ComfyWidgetType.js';
import { comfyWidgetOptions } from '../../graph/ComfyWidgetOptions.js';
import { comfyWidgetName, comfyNodeWidgets } from '../../graph/ComfyNodeWidgets.js';
import { drawsComfyPromptChoices } from '../../graph/ComfyPromptChoices.js';
import {
  currentComfyWidgetValue,
  hasCurrentComfyWidgetText,
} from '../../graph/ComfyWidgetValue.js';
import { liveExecutionPaths } from '../../graph/WorkflowExecutionPaths.js';
import { isRecord } from '../../types/common.js';
import type { ComfyGraph, ComfyNode } from '../../types/graph.js';

/** The live Comfy app, whose graph constructs prompts. */
export interface ComfySceneApp {
  readonly graph?: ComfyGraph | null;
}

/** The product's notification owner, which tells the user why a run was not queued. */
export interface SceneQueueNotice {
  pushToast(severity: 'error' | 'warn', summary: string, detail: string): void;
}
import { cubeFacePromptRole } from '../../surface/CubeFacePromptPolicy.js';
import type { WorkflowSceneMember } from '../domain/WorkflowScene.js';
import type { WorkflowSubmissionContexts } from '../application/WorkflowSubmissionContexts.js';
import {
  planWorkflowScenes,
  queuedPromptText,
  type QueuedPromptText,
  type WorkflowScenePromptField,
  type WorkflowScenePrompt,
} from '../application/WorkflowScenePlan.js';
import type { ComfyQueuePresses, LonePress } from './ComfyQueuePresses.js';

/**
 * Mark a scene prompt with its scene texts. Preparation steps copy prompts by spreading them,
 * which keeps this enumerable symbol, and Comfy serializes only named fields, never symbols.
 */
const SCENE_PROMPT = Symbol('sugarcubes.scenePrompt');
type ScenePrompt = Record<PropertyKey, unknown> & {
  [SCENE_PROMPT]?: Pick<WorkflowScenePrompt, 'texts' | 'member'> & {
    readonly order: readonly string[];
  };
};

/** Root execution IDs in the same order as the workflow's fields and Cube stack. */
export type ComfyPromptOrder = (graph: ComfyGraph) => readonly string[];

/** The wildcard seed follows the captured stack, even if the user moves a Cube. */
export function queuedSceneOrder(payload: unknown): readonly string[] | undefined {
  return isRecord(payload) ? (payload as ScenePrompt)[SCENE_PROMPT]?.order : undefined;
}

/** The scene of an expanded submission survives prompt copies and stays off the wire. */
export function queuedScene(payload: unknown): WorkflowSceneMember | undefined {
  return isRecord(payload) ? (payload as ScenePrompt)[SCENE_PROMPT]?.member : undefined;
}

/**
 * Expand a constructed prompt into its scene prompts, each owned by the original's submission.
 *
 * Fields are the multiline prompt texts of the live graph, including those inside Cubes, read at
 * the execution identities Comfy flattened them to; a field's role follows its conditioning to
 * a sampler's positive or negative input. Expanded prompts are never expanded again. A refused
 * expansion is reported to the user and rethrown so Comfy does not queue the prompt.
 */
export class ComfyWorkflowScenePrompts {
  #only: string | null = null;

  /** Read the live app whose root graph constructs the prompts being queued. */
  constructor(
    private readonly app: () => ComfySceneApp | null | undefined,
    private readonly contexts: WorkflowSubmissionContexts,
    private readonly notice: SceneQueueNotice,
    private readonly presses: Pick<ComfyQueuePresses, 'alone' | 'reported'>,
    private readonly nextId: () => string = randomUuid,
    private readonly promptOrder?: ComfyPromptOrder,
  ) {}

  /** Queue only one scene of its scene run, in a press of ComfyUI's own queue. */
  async queueScene(scene: string): Promise<LonePress> {
    return await this.presses.alone(async (press) => {
      this.#only = scene;
      try {
        await press();
      } finally {
        this.#only = null;
      }
    });
  }

  /** Return the scene prompts to queue in place of this prompt, or null to queue it unchanged. */
  expand(payload: unknown, original: unknown = payload): readonly object[] | null {
    const only = this.#only;
    this.#only = null;
    if (!isRecord(payload) || SCENE_PROMPT in payload || !isRecord(payload.output)) return null;
    const graph = this.app()?.graph;
    if (!graph) return null;
    const { fields, stacks } = queuedPromptFields(graph, payload.output);
    // Ordinary prompts need neither a stack walk nor a scene run.
    if (only === null && !fields.some(({ source }) => source?.includes('**'))) return null;
    let order: readonly string[];
    let prompts: ReturnType<typeof planWorkflowScenes>;
    try {
      order = Object.freeze([...(this.promptOrder?.(graph) ?? stacks)]);
      prompts = planWorkflowScenes(fields, order, payload.output, this.nextId(), only, (message) =>
        this.notice.pushToast('warn', 'Check scene titles', message),
      );
    } catch (error: unknown) {
      const detail = error instanceof Error ? error.message : String(error);
      this.notice.pushToast('error', 'Workflow run not queued', detail);
      this.presses.reported(error);
      throw error;
    }
    if (!prompts) return null;
    return prompts.map((prompt) => {
      const copy: ScenePrompt = {
        ...payload,
        output: prompt.nodes,
        [SCENE_PROMPT]: { texts: prompt.texts, member: prompt.member, order },
      };
      if (isRecord(original)) this.contexts.associateScene(copy, original, prompt.member);
      return copy;
    });
  }
}

/**
 * Read where a queued prompt runs each prompt text of the live workflow. A scene's prompt answers
 * with the texts its press was split from.
 */
export function queuedPromptTexts(
  root: ComfyGraph,
  payload: { readonly output: Readonly<Record<string, unknown>> },
): readonly QueuedPromptText[] {
  const scene = (payload as ScenePrompt)[SCENE_PROMPT];
  if (scene) return scene.texts;
  return queuedPromptFields(root, payload.output).fields.flatMap((field) =>
    field.source === null ? [] : [queuedPromptText(field)],
  );
}

/** Collect every prompt editor field the queued prompt carries, in graph order. */
function queuedPromptFields(
  root: ComfyGraph,
  output: Readonly<Record<string, unknown>>,
): { fields: WorkflowScenePromptField[]; stacks: string[] } {
  const fields: WorkflowScenePromptField[] = [];
  const stacks: string[] = [];
  for (const { node, path, segments } of liveExecutionPaths(root)) {
    const stack = segments[0] ?? '';
    if (segments.length === 1) stacks.push(stack);
    const field = promptField(node, path, stack, output);
    if (field) fields.push(field);
  }
  return { fields, stacks };
}

/** Describe one node's multiline prompt text field as the queued prompt carries it, or null. */
function promptField(
  node: ComfyNode,
  executionId: string,
  stack: string,
  output: Readonly<Record<string, unknown>>,
): WorkflowScenePromptField | null {
  const queued = output[executionId];
  if (!isRecord(queued) || !isRecord(queued.inputs)) return null;
  const inputs = queued.inputs;
  const widget = (comfyNodeWidgets(node) ?? []).find(
    (candidate) =>
      (comfyWidgetType(candidate) === 'customtext' ||
        comfyWidgetOptions(candidate)?.multiline === true) &&
      Object.hasOwn(inputs, comfyWidgetName(candidate)),
  );
  if (!widget) return null;
  const value = inputs[comfyWidgetName(widget)];
  return {
    node: executionId,
    input: comfyWidgetName(widget),
    stack,
    role: queuedPromptRole(executionId, output) ?? cubeFacePromptRole(node) ?? 'positive',
    source: typeof value === 'string' ? value : null,
    undrawn:
      typeof value === 'string' &&
      drawsComfyPromptChoices(node, widget) &&
      hasCurrentComfyWidgetText(widget)
        ? currentComfyWidgetValue(widget)
        : null,
  };
}

/**
 * Follow a prompt node's conditioning through the queued prompt to a sampler's positive or
 * negative input; null when it reaches neither or both.
 */
function queuedPromptRole(
  executionId: string,
  output: Readonly<Record<string, unknown>>,
): 'positive' | 'negative' | null {
  const seen = new Set<string>([executionId]);
  const queue = [executionId];
  let role: 'positive' | 'negative' | null = null;
  while (queue.length && seen.size <= 256) {
    const current = queue.shift() ?? '';
    for (const [id, node] of Object.entries(output)) {
      if (!isRecord(node) || !isRecord(node.inputs)) continue;
      for (const [name, value] of Object.entries(node.inputs)) {
        if (!Array.isArray(value) || String(value[0]) !== current) continue;
        const named = name.trim().toLowerCase();
        if (named === 'positive' || named === 'negative') {
          if (role && role !== named) return null;
          role = named;
        } else if (!seen.has(id)) {
          seen.add(id);
          queue.push(id);
        }
      }
    }
  }
  return role;
}
