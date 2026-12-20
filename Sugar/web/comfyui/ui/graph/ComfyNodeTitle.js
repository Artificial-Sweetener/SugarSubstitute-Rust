/** Preserve absence, empty text and the native getter's exact value. */
export function comfyNodeTitle(node) {
    return node.title;
}
/** Assign through the native title setter, including when restoring an empty label. */
export function setComfyNodeTitle(node, title) {
    node.title = title;
}
/** Roll back a failed rename without creating a label on a previously untitled node. */
export function restoreComfyNodeTitle(node, previous) {
    if (previous === undefined)
        delete node.title;
    else
        setComfyNodeTitle(node, previous);
}
/** Dirty snapshots preserve the two native reads for string titles. */
export function snapshotComfyNodeTitle(node) {
    return typeof node.title === 'string' ? node.title : '';
}
