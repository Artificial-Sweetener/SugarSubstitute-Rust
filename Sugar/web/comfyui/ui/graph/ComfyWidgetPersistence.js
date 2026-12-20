/** Only a literal false excludes the widget at this layer. Options are a separate policy. */
export function isTransientComfyWidget(widget) {
    return widget.serialize === false;
}
/** Exclude a newly created presentation field before exposing it to native serialization. */
export function markComfyWidgetTransient(widget) {
    widget.serialize = false;
}
