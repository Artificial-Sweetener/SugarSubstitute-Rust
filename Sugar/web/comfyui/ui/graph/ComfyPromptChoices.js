import { matchesComfySurfaceInput } from './ComfyInputWidget.js';
import { comfyNodeInputs } from './ComfyNodeSockets.js';
import { comfyNodeWidgets, comfyWidgetName } from './ComfyNodeWidgets.js';
import { hasComfySocketLink } from './ComfySocketLinks.js';
import { assignComfyWidgetValue } from './ComfyWidgetValue.js';
/** ComfyUI marks a prompt field; it tests the mark for truth, not for its type. */
function isPromptField(widget) {
    return !!widget.dynamicPrompts;
}
/** Read the serializer ComfyUI gave the field; null when it gave none. */
function promptSerializer(widget) {
    const serialize = widget.serializeValue;
    return typeof serialize === 'function' ? serialize : null;
}
/** The node every ComfyUI has whose text is such a field. */
const PROMPT_NODE = 'CLIPTextEncode';
/**
 * Whether ComfyUI draws the choices of a field's own text when it queues it. A linked field runs
 * the text of its source as that one holds it.
 */
export function drawsComfyPromptChoices(node, widget) {
    return (isPromptField(widget) &&
        !comfyNodeInputs(node)?.some((input) => matchesComfySurfaceInput(input, comfyWidgetName(widget)) && hasComfySocketLink(input)));
}
/**
 * Have ComfyUI draw the choices of a text no node of the workflow holds.
 *
 * One prompt node outside every graph takes each text in turn. ComfyUI reads the text when it is
 * asked, so a text assigned later does not change an earlier answer.
 */
export class ComfyPromptChoices {
    createNode;
    #field = null;
    constructor(createNode) {
        this.createNode = createNode;
    }
    /** Return the text as ComfyUI would queue it from a prompt field. */
    async draw(text) {
        const { node, widget, serialize } = (this.#field ??= this.#create());
        assignComfyWidgetValue(widget, text);
        const drawn = await Reflect.apply(serialize, widget, [node, 0]);
        if (typeof drawn !== 'string')
            throw new TypeError('ComfyUI returned no text for a prompt.');
        return drawn;
    }
    #create() {
        const node = this.createNode(PROMPT_NODE);
        const widget = (node && comfyNodeWidgets(node))?.find(isPromptField);
        const serialize = widget ? promptSerializer(widget) : null;
        if (!node || !widget || !serialize)
            throw new TypeError("ComfyUI's prompt field is unavailable.");
        return { node, widget, serialize };
    }
}
