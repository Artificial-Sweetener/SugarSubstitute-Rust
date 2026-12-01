/** Read a required node and retain nullish or replaced contents for this operation. */
export function comfyNodeProperties(node) {
    return node.properties;
}
/** Tolerate an absent node only on paths where the original access was optional. */
export function optionalComfyNodeProperties(node) {
    return node?.properties;
}
/** Re-read the record after validation or assignment, including a replacement installed by a native setter. */
export function establishedComfyNodeProperties(node) {
    return node.properties;
}
/** Re-read a field whose live value the caller has just checked, including any host getter replacement. */
export function rereadComfyNodeText(node, key) {
    return establishedComfyNodeProperties(node)[key];
}
/** Replace the entire native record, retaining the supplied object identity. */
export function replaceComfyNodeProperties(node, properties) {
    node.properties = properties;
}
