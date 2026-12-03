const ORDERED_VALUES = 'widgets_values';
/** The by-name copy newer hosts save beside the ordered values and can restore from. */
const NAMED_VALUES = 'widgets_values_named';
/** Inspect the current field before treating a serialized node as a source of values. */
export function hasOrderedWidgetValues(node) {
    return Array.isArray(node?.[ORDERED_VALUES]);
}
/** Read again after validation because a host accessor may replace the array. */
export function orderedWidgetValues(node) {
    return node[ORDERED_VALUES];
}
/** Install the caller's array directly on the saved node. */
export function setOrderedWidgetValues(node, values) {
    node[ORDERED_VALUES] = values;
}
/** Identify the captured entry while traversing a workflow without reading it again. */
export function isOrderedWidgetEntry(key, value) {
    return key === ORDERED_VALUES && Array.isArray(value);
}
/** Identify the host's by-name widget values while traversing a workflow. */
export function isNamedWidgetEntry(key, value) {
    return (key === NAMED_VALUES && typeof value === 'object' && value !== null && !Array.isArray(value));
}
