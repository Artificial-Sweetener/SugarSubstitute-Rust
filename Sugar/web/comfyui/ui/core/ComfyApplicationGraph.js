/** Read the live root at the point of use, including when the host has no root. */
export function comfyApplicationRootGraph(app) {
    return app.rootGraph;
}
