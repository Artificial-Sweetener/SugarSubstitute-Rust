/** Keep the installed method identity so a pending gesture can check it before invoking it. */
export function comfyNodeCollapse(node) {
    return node.collapsible === false ? undefined : node.collapse;
}
/** Keep a newly constructed presentation node expanded throughout its native lifetime. */
export function preventComfyNodeCollapse(node) {
    Object.defineProperty(node, 'collapsible', { value: false, configurable: true });
    node.collapse = preventCollapse;
}
function preventCollapse() { }
