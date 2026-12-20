/** Read the installed getter once, with its canvas as receiver. */
export function comfySelectedItems(canvas) {
    const host = canvas;
    return host?.selectedItems;
}
/**
 * Give services that keep the selection for their lifetime a set that is always the current one.
 *
 * Before Comfy 1.57 the canvas keeps one mutable set. From 1.57 it derives a new set from its
 * selection store whenever the selection changes, so a set captured once goes stale; every read
 * and command here goes to the set the canvas holds at that moment.
 */
export function requireComfySelectionSet(canvas) {
    const current = () => {
        const selection = comfySelectedItems(canvas);
        if (!(selection instanceof Set))
            throw new TypeError('LGraphCanvas.selectedItems is unavailable.');
        return selection;
    };
    return new Proxy(current(), {
        get: (_captured, key) => {
            const live = current();
            const value = Reflect.get(live, key, live);
            return typeof value === 'function'
                ? (...args) => Reflect.apply(value, live, args)
                : value;
        },
    });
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
/** Read the canvas selection map exposed alongside the native selection set. */
export function legacyComfySelectedNodes(canvas) {
    return canvas?.selected_nodes;
}
