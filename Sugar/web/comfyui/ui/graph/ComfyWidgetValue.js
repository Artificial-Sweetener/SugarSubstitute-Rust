/** Return the first available live, previous or option value, preserving identity and getter order. */
export function comfyWidgetValue(widget) {
    return widget?.value ?? widget?.last_value ?? widget?.options?.value;
}
