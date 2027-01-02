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
/** Write a run's prompt texts into the serialized workflow that is sent to run. */
import {
  isNamedWidgetEntry,
  isOrderedWidgetEntry,
} from '../../graph/ComfySerializedWidgetValues.js';
import { isRecord, type UnknownRecord } from '../../types/common.js';

type Rewrite = (texts: ReadonlyMap<string, string>) => unknown;

/** Each immutable submission snapshot can serve all its scenes without retaining a past press. */
export type WorkflowPromptTextIndex = WeakMap<object, Rewrite | null>;

/**
 * Return a workflow whose prompt widget values are replaced by the texts a run uses for them.
 *
 * `texts` maps a prompt text as the workflow holds it to the text the run uses instead: one
 * scene's text for a scene run, or a text with its wildcards resolved. Only whole widget values
 * equal to a mapped text change. A serialized Cube holds a prompt on its face and in its
 * definition, as ordered `widgets_values`, as the host's own by-name copy where it saves one, and
 * as SugarCubes' named widget values. Only the branches holding changed values are copied.
 * The downstream input projector detaches any payload it edits.
 */
export function workflowWithPromptTexts(
  workflow: unknown,
  texts: ReadonlyMap<string, string>,
  index?: WorkflowPromptTextIndex,
): unknown {
  if (!texts.size || !isRecord(workflow)) return workflow;
  let rewrite = index?.get(workflow);
  if (rewrite === undefined) {
    rewrite = indexWidgetTexts(workflow, 0, false);
    index?.set(workflow, rewrite);
  }
  return rewrite ? rewrite(texts) : workflow;
}

/** Index every string widget once, including values the first scene leaves unchanged. */
function indexWidgetTexts(value: UnknownRecord, depth: number, widgets: boolean): Rewrite | null {
  if (!widgets && depth > 64) return null;
  const branches = new Map<string, Rewrite>();
  for (const [key, entry] of Object.entries(value)) {
    if (widgets) {
      if (typeof entry === 'string') branches.set(key, (texts) => texts.get(entry) ?? entry);
    } else if (isRecord(entry)) {
      const child = indexWidgetTexts(
        entry,
        depth + 1,
        isOrderedWidgetEntry(key, entry) ||
          isNamedWidgetEntry(key, entry) ||
          key === 'sugarcubes_widget_values',
      );
      if (child) branches.set(key, child);
    }
  }
  if (!branches.size) return null;
  return (texts) => {
    let copy: UnknownRecord | unknown[] | undefined;
    for (const [key, replace] of branches) {
      const next = replace(texts);
      if (next === value[key]) continue;
      copy ??= Array.isArray(value) ? value.slice() : { ...value };
      if (Array.isArray(copy)) copy[Number(key)] = next;
      else copy[key] = next;
    }
    return copy ?? value;
  };
}
