/** Read the installed getter once, with its canvas as receiver. */
export function comfySelectedItems(canvas) {
    const host = canvas;
    return host?.selectedItems;
}
/** Capture the installed mutable set for services that retain its identity through graph conversion. */
export function requireComfySelectionSet(canvas) {
    const selection = comfySelectedItems(canvas);
    if (!(selection instanceof Set))
        throw new TypeError('LGraphCanvas.selectedItems is unavailable.');
    return selection;
}
/** The canvas command hook also accepts historical iterable selection collections. */
export function iterableComfySelection(canvas) {
    if (!canvas || typeof canvas !== 'object')
        return [];
    const items = comfySelectedItems(canvas);
    if (!items || typeof items !== 'object')
        return [];
    const iterator = Reflect.get(items, Symbol.iterator);
    return typeof iterator === 'function' ? Array.from(items) : [];
}
