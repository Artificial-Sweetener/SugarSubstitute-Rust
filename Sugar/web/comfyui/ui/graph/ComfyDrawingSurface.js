/** Resolve the native getter on each use so canvas handoff and teardown see the current element. */
export function comfyDrawingElement(canvas) {
    return canvas?.canvas;
}
