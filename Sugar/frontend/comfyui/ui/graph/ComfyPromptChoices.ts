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
/** Use ComfyUI's own treatment of a prompt field: it draws `{a|b}` choices and drops notes. */
import type { ComfyNode, ComfyWidget } from '../types/graph.js';
import { matchesComfySurfaceInput } from './ComfyInputWidget.js';
import { comfyNodeInputs } from './ComfyNodeSockets.js';
import { comfyNodeWidgets, comfyWidgetName } from './ComfyNodeWidgets.js';
import { hasComfySocketLink } from './ComfySocketLinks.js';
import { assignComfyWidgetValue } from './ComfyWidgetValue.js';

type PromptSerializer = (node: ComfyNode, index: number) => unknown;

/** ComfyUI marks a prompt field; it tests the mark for truth, not for its type. */
function isPromptField(widget: ComfyWidget): boolean {
  return !!widget.dynamicPrompts;
}

/** Read the serializer ComfyUI gave the field; null when it gave none. */
function promptSerializer(widget: ComfyWidget): PromptSerializer | null {
  const serialize = widget.serializeValue;
  return typeof serialize === 'function' ? (serialize as PromptSerializer) : null;
}

/** A prompt field outside every graph. */
interface PromptField {
  readonly node: ComfyNode;
  readonly widget: ComfyWidget;
  readonly serialize: PromptSerializer;
}

/** The node every ComfyUI has whose text is such a field. */
const PROMPT_NODE = 'CLIPTextEncode';

/**
 * Whether ComfyUI draws the choices of a field's own text when it queues it. A linked field runs
 * the text of its source as that one holds it.
 */
export function drawsComfyPromptChoices(node: ComfyNode, widget: ComfyWidget): boolean {
  return (
    isPromptField(widget) &&
    !comfyNodeInputs(node)?.some(
      (input) =>
        matchesComfySurfaceInput(input, comfyWidgetName(widget)) && hasComfySocketLink(input),
    )
  );
}

/**
 * Have ComfyUI draw the choices of a text no node of the workflow holds.
 *
 * One prompt node outside every graph takes each text in turn. ComfyUI reads the text when it is
 * asked, so a text assigned later does not change an earlier answer.
 */
export class ComfyPromptChoices {
  #field: PromptField | null = null;

  constructor(private readonly createNode: (type: string) => ComfyNode | null) {}

  /** Return the text as ComfyUI would queue it from a prompt field. */
  async draw(text: string): Promise<string> {
    const { node, widget, serialize } = (this.#field ??= this.#create());
    assignComfyWidgetValue(widget, text);
    const drawn = await Reflect.apply(serialize, widget, [node, 0]);
    if (typeof drawn !== 'string') throw new TypeError('ComfyUI returned no text for a prompt.');
    return drawn;
  }

  #create(): PromptField {
    const node = this.createNode(PROMPT_NODE);
    const widget = (node && comfyNodeWidgets(node))?.find(isPromptField);
    const serialize = widget ? promptSerializer(widget) : null;
    if (!node || !widget || !serialize)
      throw new TypeError("ComfyUI's prompt field is unavailable.");
    return { node, widget, serialize };
  }
}
