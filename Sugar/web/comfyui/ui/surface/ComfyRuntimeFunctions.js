/** Function names retained by the installed Vue vendor and Comfy node modules. */
export const comfyRuntimeFunctionName = {
    render: 'render',
    createVNode: 'h',
    nodeData: 'extractVueNodeData',
    slotLayout: 'requestSlotLayoutSyncForAllNodes',
};
/** Bind the same unbound native functions for component mounts and Nodes 2. */
export function resolveComfyVueRenderRuntime(module) {
    const render = findNamedFunction(module, comfyRuntimeFunctionName.render);
    const h = findNamedFunction(module, comfyRuntimeFunctionName.createVNode);
    if (!render || !h)
        return null;
    return {
        render: (vnode, target) => {
            render(vnode, target);
        },
        h: (component, props, children) => children === undefined ? h(component, props) : h(component, props, children),
    };
}
/** Resolve the exported node converter before the loader tries its private source form. */
export function resolveComfyNodeDataFunction(module) {
    return findNamedFunction(module, comfyRuntimeFunctionName.nodeData);
}
/** Resolve Comfy's optional global socket remeasurement function. */
export function resolveComfySlotLayoutFunction(module) {
    return findNamedFunction(module, comfyRuntimeFunctionName.slotLayout);
}
/** Resolve a minified ESM export by its retained function name. */
function findNamedFunction(module, expectedName) {
    for (const value of Object.values(module)) {
        if (typeof value === 'function' && value.name === expectedName) {
            return value;
        }
    }
    return null;
}
