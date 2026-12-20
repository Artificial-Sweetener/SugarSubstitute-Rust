/** Return the current native element for validation in the receiving document. */
export function comfyWidgetElement(widget) {
    return widget.element;
}
/** Honor only an explicit native disabled state. */
export function isComfyWidgetDisabled(widget) {
    return widget.computedDisabled === true;
}
