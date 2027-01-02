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
/** Plan one queued prompt per authored prompt scene, as Substitute's scene generation did. */
import { materializeScenePrompt, parseScenes } from '../../../../sugarprompt/core/src/index.js';
import { analyzeWorkflowScenes } from '../../../../sugarprompt/services/src/index.js';
import { isRecord } from '../../types/common.js';
import { freezeWorkflowSceneRun, type WorkflowSceneMember } from '../domain/WorkflowScene.js';

/** One prompt field of the workflow as the queued prompt carries it. */
export interface WorkflowScenePromptField {
  /** Execution identity of the node that owns the field in the queued prompt. */
  readonly node: string;
  readonly input: string;
  /** The Cube or top-level node that holds the field; stack order ranks these. */
  readonly stack: string;
  readonly role: 'positive' | 'negative';
  /** The field's text, or null when the queued prompt links it from another node. */
  readonly source: string | null;
  /** The text ComfyUI drew `source` from; null when the queue carries the text as it was typed. */
  readonly undrawn: string | null;
}

/** Where a queued prompt runs one text of the workflow. */
export interface QueuedPromptText {
  readonly node: string;
  readonly input: string;
  /** The whole text as the workflow holds it. */
  readonly typed: string;
  /** Whether ComfyUI drew the queued text from the typed one. */
  readonly drawn: boolean;
}

/** The queued-prompt node map: execution identity to `{ class_type, inputs }`. */
export type WorkflowPromptNodes = Readonly<Record<string, unknown>>;

/** One scene's prompt nodes with every scene-bearing field materialized for that scene. */
export interface WorkflowScenePrompt {
  readonly member: WorkflowSceneMember;
  readonly nodes: WorkflowPromptNodes;
  readonly texts: readonly QueuedPromptText[];
}

/**
 * Split a prompt whose fields author more than one scene into one prompt per scene.
 *
 * The first positive field in stack order names the scenes; every text field becomes its universal
 * text joined with its block for the scene. Linked fields keep their link. A workflow with one
 * scene or none queues unchanged and yields null. Unmatched and repeated titles are reported
 * together. The first block for each title wins. An explicit selection runs only that scene.
 */
export function planWorkflowScenes(
  fields: readonly WorkflowScenePromptField[],
  stackOrder: readonly string[],
  nodes: WorkflowPromptNodes,
  runId: string,
  only: string | null = null,
  warn?: (message: string) => void,
): readonly WorkflowScenePrompt[] | null {
  const stacks = new Set(fields.map((field) => field.stack));
  const analysis = analyzeWorkflowScenes({
    revision: 'queue',
    stackOrder: [...stackOrder.filter((stack) => stacks.has(stack))],
    prompts: fields.map((field) => ({
      id: JSON.stringify([field.node, field.input]),
      stackId: field.stack,
      role: field.role,
      linkable: field.source !== null,
      source: field.source,
    })),
  });
  const duplicates = new Set(analysis.diagnostics.flatMap((item) => item.duplicateKeys));
  const unmatched = new Set(analysis.diagnostics.flatMap((item) => item.orphanKeys));
  const ordinary = analysis.scenes.length <= 1 && only === null;
  if (only !== null && !analysis.scenes.some((scene) => scene.key === only))
    throw new Error('The chosen prompt scene is no longer in the workflow.');
  if (duplicates.size || unmatched.size) {
    const notes = [
      duplicates.size ? 'Repeated titles: ' + titles(duplicates) + '.' : '',
      unmatched.size ? 'Missing from the first positive prompt: ' + titles(unmatched) + '.' : '',
      ordinary
        ? 'Fewer than two distinct scenes were defined there. This runs as one prompt.'
        : 'Only the first block for each matching title is used.',
    ];
    warn?.(notes.filter(Boolean).join(' '));
  }
  if (ordinary) return null;
  const run = freezeWorkflowSceneRun({ id: runId, scenes: analysis.scenes });
  const documents = fields.flatMap((field) =>
    field.source === null ? [] : [{ field, textFor: indexSceneText(field.source) }],
  );
  const texts = Object.freeze(documents.map(({ field }) => queuedPromptText(field)));
  const scenes = only === null ? run.scenes : run.scenes.filter((scene) => scene.key === only);
  return Object.freeze(
    scenes.map((scene) => {
      const copy: Record<string, unknown> = { ...nodes };
      for (const { field, textFor } of documents) {
        const node = copy[field.node];
        if (!isRecord(node) || !isRecord(node.inputs)) continue;
        const text = textFor(scene.key);
        copy[field.node] = { ...node, inputs: { ...node.inputs, [field.input]: text } };
      }
      return Object.freeze({
        member: Object.freeze({ run, key: scene.key }),
        nodes: Object.freeze(copy),
        texts,
      });
    }),
  );
}

/** Say where a queued prompt runs a field's text, and what the workflow holds for it. */
export function queuedPromptText(field: WorkflowScenePromptField): QueuedPromptText {
  return {
    node: field.node,
    input: field.input,
    typed: field.undrawn ?? field.source ?? '',
    drawn: field.undrawn !== null,
  };
}

/** Parse a field once, whether typed directly or drawn by ComfyUI for the whole run. */
export function indexSceneText(text: string): (key: string) => string {
  const { universalText, scenes } = parseScenes(text);
  const blocks = new Map<string, string>();
  for (const { marker, text: body } of scenes)
    if (!marker.duplicate) blocks.set(marker.normalizedKey, body);
  return (key) => materializeScenePrompt(universalText, blocks.get(key) ?? '');
}

/** Keep a single warning readable even for a long script. */
function titles(keys: ReadonlySet<string>): string {
  const names = [...keys]
    .slice(0, 3)
    .map((name) => name.slice(0, 64))
    .join(', ');
  return keys.size > 3 ? names + ' and ' + String(keys.size - 3) + ' more' : names;
}
