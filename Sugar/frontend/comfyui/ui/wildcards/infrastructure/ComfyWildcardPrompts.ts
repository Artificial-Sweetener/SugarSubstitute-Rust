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
/** Resolve the wildcards of a run Comfy is about to queue. */
import {
  comfyNodeProperties,
  optionalComfyNodeProperties,
} from '../../graph/ComfyNodeProperties.js';
import { readExactDigits } from '../../workflow/ExactIntegerRelations.js';
import { liveExecutionPaths } from '../../graph/WorkflowExecutionPaths.js';
import {
  workflowWithPromptTexts,
  type WorkflowPromptTextIndex,
} from '../../execution/application/WorkflowPromptTexts.js';
import {
  queuedPromptTexts,
  queuedScene,
  queuedSceneOrder,
  type ComfySceneApp,
} from '../../execution/infrastructure/ComfyWorkflowScenePrompts.js';
import type { WorkflowSceneMember } from '../../execution/domain/WorkflowScene.js';
import type { ComfyPromptChoices } from '../../graph/ComfyPromptChoices.js';
import {
  indexSceneText,
  type QueuedPromptText,
} from '../../execution/application/WorkflowScenePlan.js';
import { isRecord, type UnknownRecord } from '../../types/common.js';
import type { ComfyGraph } from '../../types/graph.js';
import {
  resolveWildcardTexts,
  type WildcardCandidates,
} from '../application/WildcardPromptResolution.js';

import { primarySeedInputs } from '../../relations/domain/FieldMeaning.js';

/**
 * Give a queued run its prompt texts with every wildcard resolved.
 *
 * The texts are the multiline prompt fields of the live graph as the queued prompt carries them,
 * after scene expansion. ComfyUI has already drawn the `{a|b}` choices of its own prompt fields,
 * which also takes the braces off a wildcard. Such a field is resolved from the text as typed,
 * and ComfyUI draws the choices of the result, once for all scenes of one press. The seed is the first seed of the queued prompt in
 * workflow stack order, which is also the global seed whenever the workflow overrides it. The
 * workflow the person authored keeps its wildcards; only what is sent to run is resolved. With
 * resolution turned off in Prompt Editing's settings, no wildcard is resolved.
 */
export class ComfyWildcardPrompts {
  readonly #workflowTexts: WorkflowPromptTextIndex = new WeakMap();
  readonly #seeds = new WeakMap<object, { seed: string | null; entropy: string }>();
  readonly #runDraws = new WeakMap<
    object,
    Map<string, Promise<ReturnType<typeof indexSceneText>>>
  >();

  /** Read the live app whose root graph constructed the prompt, and the wildcard library. */
  constructor(
    private readonly app: () => ComfySceneApp | null | undefined,
    private readonly library: WildcardCandidates,
    private readonly choices: Pick<ComfyPromptChoices, 'draw'>,
    private readonly resolving: () => boolean,
    private readonly entropy: () => string = () =>
      String(crypto.getRandomValues(new BigUint64Array(1))[0] ?? 0n),
  ) {}

  /** Return the queued prompt with its prompt fields resolved, or the same prompt unchanged. */
  async prompt(payload: unknown): Promise<unknown> {
    const graph = this.app()?.graph;
    if (!graph || !this.resolving() || !hasOutput(payload)) return payload;
    const fields = queuedPromptTexts(graph, payload).flatMap((field) => {
      const source = field.drawn ? field.typed : queuedText(payload.output, field);
      return source === null ? [] : [{ ...field, source }];
    });
    const scene = queuedScene(payload);
    const run = scene?.run;
    const { seed, entropy } = this.#seedFor(graph, payload, run);
    const resolved = await resolveWildcardTexts(
      fields.map((field) => field.source),
      seed,
      entropy,
      this.library,
      run,
    );
    if (!resolved.size) return payload;
    const nodes: Record<string, unknown> = { ...payload.output };
    for (const field of fields) {
      const text = resolved.get(field.source);
      const queued = nodes[field.node];
      if (text === undefined || !isRecord(queued) || !isRecord(queued.inputs)) continue;
      const sent = field.drawn ? await this.#draw(text, scene) : text;
      nodes[field.node] = { ...queued, inputs: { ...queued.inputs, [field.input]: sent } };
    }
    return { ...payload, output: nodes };
  }

  /**
   * Settle a Cube run: its queued prompt, and the workflow with the texts that prompt runs with.
   *
   * The queued prompt alone decides what a run says: ComfyUI's choices, its one scene and its
   * wildcards are settled there. The workflow still holds each text as it was typed.
   */
  async cubeRun(
    payload: unknown,
    workflow: unknown,
  ): Promise<{ readonly payload: unknown; readonly workflow: unknown }> {
    const graph = this.app()?.graph;
    if (!graph || !hasOutput(payload)) return { payload, workflow };
    const fields = queuedPromptTexts(graph, payload);
    const run = await this.prompt(payload);
    const texts = new Map<string, string>();
    for (const field of fields) {
      const text = hasOutput(run) ? queuedText(run.output, field) : null;
      if (text !== null && !texts.has(field.typed)) texts.set(field.typed, text);
    }
    return {
      payload: run,
      workflow: workflowWithPromptTexts(
        workflow,
        new Map([...texts].filter(([typed, text]) => typed !== text)),
        queuedScene(payload) ? this.#workflowTexts : undefined,
      ),
    };
  }

  /** Have ComfyUI draw a whole text's choices, once per scene run, and cut it to the scene. */
  async #draw(text: string, scene: WorkflowSceneMember | undefined): Promise<string> {
    if (!scene) return await this.choices.draw(text);
    let draws = this.#runDraws.get(scene.run);
    if (!draws) this.#runDraws.set(scene.run, (draws = new Map()));
    let drawn = draws.get(text);
    if (!drawn) {
      drawn = this.choices.draw(text).then(indexSceneText);
      draws.set(text, drawn);
    }
    return (await drawn)(scene.key);
  }

  /** Use a single seed lookup or entropy draw even when the graph contains many Cubes. */
  #seedFor(
    graph: ComfyGraph,
    payload: UnknownRecord & { output: UnknownRecord },
    run: object | undefined,
  ): { seed: string | null; entropy: string } {
    const known = run && this.#seeds.get(run);
    if (known) return known;
    const seed = queuedPromptSeed(graph, payload.output, queuedSceneOrder(payload));
    const sample = { seed, entropy: seed ?? this.entropy() };
    if (run) this.#seeds.set(run, sample);
    return sample;
  }
}

/** Whether a payload carries the node map ComfyUI built for the queue. */
function hasOutput(payload: unknown): payload is UnknownRecord & { output: UnknownRecord } {
  return isRecord(payload) && isRecord(payload.output);
}

/** Read the text a queued prompt runs in one field; null when it links the field instead. */
function queuedText(
  output: Readonly<Record<string, unknown>>,
  field: Pick<QueuedPromptText, 'node' | 'input'>,
): string | null {
  const node = output[field.node];
  const text = isRecord(node) && isRecord(node.inputs) ? node.inputs[field.input] : null;
  return typeof text === 'string' ? text : null;
}

/**
 * Read the run's seed: the first whole-number seed input of the queued prompt, searching the
 * workflow's top-level nodes in stack order and each Cube's nodes in graph order.
 */
export function queuedPromptSeed(
  root: ComfyGraph,
  output: Readonly<Record<string, unknown>>,
  stack?: readonly string[],
): string | null {
  const visits = liveExecutionPaths(root);
  const order = stack && new Map(stack.map((id, i) => [id, i]));
  const rank = (segments: readonly string[]) =>
    order?.get(segments[0] ?? '') ?? Number.MAX_SAFE_INTEGER;
  // Stable sorting keeps each Cube's internal graph order, including exact seed bindings.
  const ordered = order ? [...visits].sort((a, b) => rank(a.segments) - rank(b.segments)) : visits;
  for (const { path, node, chain } of ordered) {
    const queued = output[path];
    const inputs = isRecord(queued) && isRecord(queued.inputs) ? queued.inputs : null;
    for (const name of inputs ? primarySeedInputs(inputs) : []) {
      const value = literalSeed(inputs?.[name], output);
      if (typeof value === 'string' && /^-?[0-9]{1,40}$/u.test(value))
        return BigInt(value).toString();
      if (typeof value !== 'number' || !Number.isInteger(value)) continue;
      if (!Number.isSafeInteger(value)) {
        const cube = optionalComfyNodeProperties(chain[0])?.sugarcubes_cube;
        const symbol = comfyNodeProperties(node)?.sugarcubes_symbol;
        if (isRecord(cube) && typeof cube.instance_id === 'string' && typeof symbol === 'string') {
          const digits = readExactDigits(
            root,
            { instanceId: cube.instance_id, nodeSymbol: symbol, inputName: name },
            value,
          );
          if (digits && /^-?[0-9]{1,40}$/u.test(digits)) return BigInt(digits).toString();
        }
      }
      return BigInt(value).toString();
    }
  }
  return null;
}

/** Comfy's Int primitive passes its value through unchanged. Other links may compute a seed at execution. */
function literalSeed(value: unknown, output: Readonly<Record<string, unknown>>): unknown {
  if (!Array.isArray(value) || value.length !== 2 || value[1] !== 0) return value;
  const upstream = output[String(value[0])];
  return isRecord(upstream) && upstream.class_type === 'PrimitiveInt' && isRecord(upstream.inputs)
    ? upstream.inputs.value
    : null;
}
