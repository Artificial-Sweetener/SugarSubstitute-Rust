/** Return the first available live, previous or option value, preserving identity and getter order. */
export function comfyWidgetValue(widget) {
    return widget?.value ?? widget?.last_value ?? widget?.options?.value;
}
/** Assign the native field once, allowing its installed setter to normalize or reject the value. */
export function assignComfyWidgetValue(widget, value) {
    widget.value = value;
}
