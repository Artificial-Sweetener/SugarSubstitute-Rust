import { coordinateOrZero } from './VectorUtils.js';
/** Consult the current host getter for each observation. */
export function comfyNodePosition(node) {
    return node.pos;
}
/** Coerce one coordinate for layouts that use the origin when position is absent or non-finite. */
export function comfyNodeCoordinateOrZero(node, axis) {
    return coordinateOrZero(comfyNodePosition(node)?.[axis]);
}
/** Use the native setter for geometry notification and retain the existing coordinate vector. */
export function writeNativeCubePosition(node, position) {
    node.setPos?.(position[0], position[1]);
    restoreNativeCubePosition(node, position);
}
/** Restore coordinates without invoking a setter that has already failed. */
export function restoreNativeCubePosition(node, position) {
    if (!node.pos)
        throw new TypeError('Cube reorder target has no native position.');
    node.pos[0] = position[0];
    node.pos[1] = position[1];
}
/** Replace the native position for newly created override nodes. */
export function assignComfyNodePosition(node, position) {
    node.pos = position;
}
/** Notify the Vue layout store of a moved resize origin, falling back to a replacement tuple. */
export function setComfyResizeOrigin(node, position) {
    if (node.setPos) {
        node.setPos(position[0], position[1]);
        return;
    }
    node.pos = [...position];
}
/** Preserve a native array during authored layout and use the host setter for other vector forms. */
export function writeComfyPresentationOrigin(node, target) {
    if (Array.isArray(node.pos)) {
        node.pos[0] = target[0];
        node.pos[1] = target[1];
    }
    else {
        node.pos = target;
    }
}
/** Add a relative move through the currently attached coordinate vector. */
export function translateComfyNode(node, delta) {
    if (!node || !node.pos || typeof node.pos[0] === 'undefined') {
        return;
    }
    node.pos[0] = coordinateOrZero(node.pos[0]) + delta[0];
    node.pos[1] = coordinateOrZero(node.pos[1]) + delta[1];
}
/** Place a freshly decoded graph node relative to the Cube's authored origin. */
export function placeComfyNodeAtOffset(node, point, origin) {
    node.pos[0] = point[0] - origin[0];
    node.pos[1] = point[1] - origin[1];
}
