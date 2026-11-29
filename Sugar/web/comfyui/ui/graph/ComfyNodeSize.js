import { writeComfyVector } from './VectorUtils.js';
/** Consult the current host getter for each observation. */
export function comfyNodeSize(node) {
    return node.size;
}
/** Read the renderer's measured size independently of the authored native dimensions. */
export function comfyNodeRenderingSize(node) {
    return node.renderingSize;
}
/** Give the native setter its own copy, then enforce the frame on the live vector it installed. */
export function setComfyCubeFrameSize(node, size) {
    requestCopiedSize(node, size);
    writeComfyVector(node.size, size);
}
/** Notify the native widget layout after the renderer has committed both dimensions. */
export function resizeComfyCubeFrame(node, size) {
    setComfyCubeFrameSize(node, size);
    node.onResize?.([...size]);
}
/** Enforce a measured minimum, resolving the live vector separately for each coordinate. */
export function expandComfyCubeFrame(node, size) {
    requestCopiedSize(node, size);
    commitLiveSize(node, size);
    node.onResize?.([...size]);
}
/** Preserve the configured size and the native setter's ability to mutate that exact tuple. */
export function configureComfyNodeSize(node, size) {
    node.setSize?.(size);
    commitLiveSize(node, size);
}
/** Restore the borrowed drawing size before Comfy arranges its native slots again. */
export function restoreComfyPresentationSize(node, original) {
    if (original !== null && node.size) {
        node.size[0] = original[0];
        node.size[1] = original[1];
    }
}
/** Resolve the required native setter before constructing a size derived from the current node. */
export function setRequiredComfyNodeSize(node, size) {
    node.setSize(size());
}
/** Apply one temporary body size so Comfy lays out the exact face card. */
export function applyComfyPresentationSize(node, presentationWidth, presentationHeight) {
    const width = Number(presentationWidth);
    const height = Number(presentationHeight);
    if (!node.size)
        return null;
    const hasWidth = Number.isFinite(width) && width > 0;
    const hasHeight = Number.isFinite(height) && height > 0;
    if (!hasWidth && !hasHeight)
        return null;
    const originalSize = [Number(node.size[0]), Number(node.size[1])];
    if (hasWidth)
        node.size[0] = width;
    if (hasHeight)
        node.size[1] = height;
    return originalSize;
}
/** Write one negotiated size through the host API while preserving vector identity. */
export function writeComfyNodeSize(node, target) {
    if (typeof node.setSize === 'function') {
        node.setSize(target);
    }
    else if (Array.isArray(node.size)) {
        node.size[0] = target[0];
        node.size[1] = target[1];
        node.onResize?.(target);
    }
    else {
        node.size = target;
        node.onResize?.(target);
    }
}
/** Give each native setter call its own tuple only when the host has a setter. */
function requestCopiedSize(node, size) {
    node.setSize?.([...size]);
}
/** Re-read the live vector after the first dimension in case its setter swapped storage. */
function commitLiveSize(node, size) {
    node.size[0] = size[0];
    node.size[1] = size[1];
}
/** Check the inherited native size method before registering an override-node constructor. */
export function hasComfyNodeSizeSetter(prototype) {
    return typeof prototype.setSize === 'function';
}
