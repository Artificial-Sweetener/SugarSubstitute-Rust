/** Read the explicit presentation marker before building a workflow section. */
export function isPresentationOnlyNode(node) {
    return node.sugarcubesPresentationOnly === true;
}
