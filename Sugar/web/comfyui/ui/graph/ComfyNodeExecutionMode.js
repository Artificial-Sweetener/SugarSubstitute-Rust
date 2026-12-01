/** LiteGraph's numeric execution modes. */
export const comfyExecutionMode = Object.freeze({ always: 0, never: 2, bypass: 4 });
/** Preserve the original slot, including an absent or malformed value needed for rollback. */
export function comfyNodeMode(node) {
    return node.mode;
}
/** Use the host setter without normalizing a caller's authored or captured value. */
export function setComfyNodeMode(node, value) {
    node.mode = value;
}
/** Whether the node currently passes its inputs through without running. */
export function isComfyNodeBypassed(node) {
    return node.mode === comfyExecutionMode.bypass;
}
/** Check mute first, then read the live slot again for bypass, as the prompt adapter does. */
export function skipsComfyNodeExecution(node) {
    return node.mode === comfyExecutionMode.never || isComfyNodeBypassed(node);
}
/** Relations read the current numeric slot again after the host shape check. */
export function numericComfyNodeMode(node) {
    return typeof node.mode === 'number' ? node.mode : comfyExecutionMode.always;
}
/** A bypassed relation inherits its stored active mode, defaulting to ordinary execution. */
export function activeComfyRelationMode(node) {
    return typeof node.mode === 'number' && node.mode !== comfyExecutionMode.bypass
        ? node.mode
        : comfyExecutionMode.always;
}
/** Authored implementations persist positive integers, including modes unknown to SugarCubes. */
export function authoredExecutionMode(value) {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null;
}
/** Empty and invalid modes leave the new node's native default untouched. */
export function applyAuthoredExecutionMode(node, value) {
    const mode = authoredExecutionMode(value);
    if (mode !== null)
        setComfyNodeMode(node, mode);
}
/** Version replacement uses the live value following the numeric check on its source. */
export function copyComfyNodeMode(source, target) {
    if (typeof source.mode === 'number')
        setComfyNodeMode(target, source.mode);
}
