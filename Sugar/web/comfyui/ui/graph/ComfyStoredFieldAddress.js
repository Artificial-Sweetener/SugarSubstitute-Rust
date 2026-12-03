/**
 * The address Comfy stores one field's value under; fields with one address are one value.
 *
 * Comfy addresses a stored value by its root workflow, the field's node id and the field's name.
 */
export function comfyStoredFieldAddress(widget) {
    const address = Reflect.get(widget, 'widgetId');
    return typeof address === 'string' && address !== '' ? address : null;
}
