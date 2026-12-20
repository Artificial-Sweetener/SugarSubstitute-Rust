/** Read only the workflow type, retaining an absent, empty or accessor-backed value. */
export function comfyNodeType(node) {
    return node.type;
}
/** Read the registered class independently when both names participate in matching. */
export function comfyNodeClassType(node) {
    return node.class_type;
}
/** Resolve the workflow type first, including a deliberately empty string. */
export function comfyWorkflowNodeType(node) {
    return node.type ?? node.class_type;
}
/** A missing type renders as an empty key in search results and loader catalogs. */
export function comfyWorkflowTypeName(node) {
    return comfyWorkflowNodeType(node) ?? '';
}
/** Native class semantics prefer the registered class even when the workflow type is present. */
export function registeredComfyClassName(node) {
    return node.class_type ?? node.type ?? '';
}
/** Return the registered class used by visual and prompt policies. */
export function trimmedComfyClassName(node) {
    return registeredComfyClassName(node).trim();
}
/** Only a truthy native workflow type can identify a Cube marker. */
export function hasComfyNodeType(node) {
    return Boolean(node?.type);
}
/** Creation and visible titles fall back to the registered class for an empty workflow type. */
export function firstNonemptyComfyNodeType(node) {
    return node.type || node.class_type;
}
/** Surface inference skips whitespace-only names and re-reads a validated getter before trimming. */
export function surfaceComfyNodeClass(node) {
    if (typeof node?.type === 'string' && node.type.trim())
        return node.type.trim();
    if (typeof node?.class_type === 'string' && node.class_type.trim())
        return node.class_type.trim();
    return '';
}
/** Native control boundaries re-read a string workflow type and preserve its whitespace. */
export function comfyNodeTypeText(node) {
    return typeof node.type === 'string' ? node.type : '';
}
/** Preserve native type setters during subgraph cloning and node registration. */
export function setComfyNodeType(node, type) {
    node.type = type;
}
/** Capture the native value and ownership before a copied node takes its new definition type. */
export function captureNodeTypeRestoration(node) {
    const original = Object.getOwnPropertyDescriptor(node, 'type');
    const value = node.type;
    return () => {
        if (original && 'value' in original) {
            Object.defineProperty(node, 'type', original);
        }
        else if (!original && Object.hasOwn(node, 'type')) {
            delete node.type;
        }
        else if (node.type !== value) {
            if (!Reflect.set(node, 'type', value))
                throw new TypeError('Could not restore the native node type.');
        }
    };
}
