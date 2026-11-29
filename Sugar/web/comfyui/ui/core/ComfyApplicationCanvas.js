/** Read only the root graph candidate, allowing viewport pickers to evaluate their remaining candidates. */
export function comfyRootGraphCanvas(app) {
    return app?.graph?.canvas;
}
/** Prefer the installed application canvas and consult its root graph only when needed. */
export function currentComfyApplicationCanvas(app) {
    return app?.canvas ?? comfyRootGraphCanvas(app) ?? null;
}
