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
import { workflowWithPromptTexts } from '../../execution/application/WorkflowPromptTexts.js';
import {
  queuedPromptFields,
  queuedSceneRun,
  type ComfySceneApp,
} from '../../execution/infrastructure/ComfyWorkflowScenePrompts.js';
import { isRecord } from '../../types/common.js';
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
 * after scene expansion. The seed is the first seed of the queued prompt in workflow stack
 * order, which is also the global seed whenever the workflow overrides it. The workflow the
 * person authored keeps its wildcards; only what is sent to run is resolved. With resolution
 * turned off in Prompt Editing's settings, every run is sent as written.
 */
export class ComfyWildcardPrompts {
  readonly #runEntropy = new WeakMap<object, string>();

  /** Read the live app whose root graph constructed the prompt, and the wildcard library. */
  constructor(
    private readonly app: () => ComfySceneApp | null | undefined,
    private readonly library: WildcardCandidates,
    private readonly resolving: () => boolean,
    private readonly entropy: () => string = () =>
      String(crypto.getRandomValues(new BigUint64Array(1))[0] ?? 0n),
  ) {}

  /** Return the queued prompt with its prompt fields resolved, or the same prompt unchanged. */
  async prompt(payload: unknown): Promise<unknown> {
    if (!isRecord(payload) || !isRecord(payload.output)) return payload;
    const graph = this.app()?.graph;
    if (!graph) return payload;
    const output = payload.output;
    const fields = queuedPromptFields(graph, output).fields;
    const resolved = await this.#resolve(graph, output, payload, fields);
    if (!resolved.size) return payload;
    const nodes: Record<string, unknown> = { ...output };
    for (const field of fields) {
      const text = field.source === null ? undefined : resolved.get(field.source);
      const queued = nodes[field.node];
      if (text === undefined || !isRecord(queued) || !isRecord(queued.inputs)) continue;
      nodes[field.node] = { ...queued, inputs: { ...queued.inputs, [field.input]: text } };
    }
    return { ...payload, output: nodes };
  }

  /** Give a workflow sent to run directly the resolved text of each of its prompt fields. */
  async workflow(payload: unknown, workflow: unknown): Promise<unknown> {
    const graph = this.app()?.graph;
    if (!graph || !isRecord(payload) || !isRecord(payload.output)) return workflow;
    return workflowWithPromptTexts(workflow, await this.#resolve(graph, payload.output, payload));
  }

  /** Resolve the queued prompt's field texts with the run's seed. */
  async #resolve(
    graph: ComfyGraph,
    output: Readonly<Record<string, unknown>>,
    payload: object,
    fields = queuedPromptFields(graph, output).fields,
  ): Promise<ReadonlyMap<string, string>> {
    if (!this.resolving()) return new Map();
    const texts = fields.flatMap((field) => (field.source === null ? [] : [field.source]));
    const seed = queuedPromptSeed(graph, output);
    const run = queuedSceneRun(payload);
    return resolveWildcardTexts(texts, seed, seed ?? this.#entropyFor(run), this.library, run);
  }

  /** Draw entropy once per scene run, so every scene of one queued prompt picks alike. */
  #entropyFor(run: object | undefined): string {
    if (!run) return this.entropy();
    let entropy = this.#runEntropy.get(run);
    if (entropy === undefined) {
      entropy = this.entropy();
      this.#runEntropy.set(run, entropy);
    }
    return entropy;
  }
}

/**
 * Read the run's seed: the first whole-number seed input of the queued prompt, searching the
 * workflow's top-level nodes in stack order and each Cube's nodes in graph order.
 */
export function queuedPromptSeed(
  root: ComfyGraph,
  output: Readonly<Record<string, unknown>>,
): string | null {
  for (const { path, node, chain } of liveExecutionPaths(root)) {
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
