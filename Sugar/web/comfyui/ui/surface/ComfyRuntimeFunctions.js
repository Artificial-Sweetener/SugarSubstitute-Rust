/** Function names retained by the installed Vue vendor and Comfy node modules. */
export const comfyRuntimeFunctionName = {
    componentFactory: 'defineComponent',
    render: 'render',
    createVNode: 'h',
    nodeData: 'extractVueNodeData',
    slotLayout: 'requestSlotLayoutSyncForAllNodes',
    nodeMenu: 'showNodeOptions',
};
/** Read the installed bundler's final named export table without running any module code. */
export function installedExports(source) {
    const table = /\bexport\s*\{([^{}]+)\}\s*;?\s*(?:\/\/# sourceMappingURL=[^\n]*\s*)?$/.exec(source);
    if (!table?.[1])
        return null;
    const bindings = new Map();
    const aliases = new Set();
    for (const item of table[1].split(',')) {
        const match = /^([\w$]+)(?:\s+as\s+([\w$]+))?$/.exec(item.trim());
        const name = match?.[1];
        if (!name)
            return null;
        const alias = match?.[2] ?? name;
        if (aliases.has(alias) || bindings.has(name))
            return null;
        aliases.add(alias);
        bindings.set(name, alias);
    }
    return bindings;
}
/** Check the retained name, live alias, call shape and identity without invoking an export. */
function verifiedFunction(module, bindings, name, arity) {
    const alias = bindings.get(name);
    if (!alias)
        return null;
    const seen = new Set();
    let selected = null;
    for (const [key, property] of Object.entries(Object.getOwnPropertyDescriptors(module))) {
        const value = property.value;
        if (typeof value !== 'function' || value.name !== name)
            continue;
        const fn = value;
        seen.add(fn);
        if (key === alias && value.length === arity)
            selected = fn;
    }
    return seen.size === 1 ? selected : null;
}
/** A declared public export cannot fall through to a private copy if the live binding is invalid. */
export function exportsComfyNodeData(source) {
    return installedExports(source)?.has(comfyRuntimeFunctionName.nodeData) ?? false;
}
/** Check the vendor's linked primitives before evaluating an installed renderer. */
export function comfyVueFactoryExport(source) {
    const bindings = installedExports(source);
    if (!bindings?.has(comfyRuntimeFunctionName.render) ||
        !bindings.has(comfyRuntimeFunctionName.createVNode))
        return null;
    return bindings.get(comfyRuntimeFunctionName.componentFactory) ?? null;
}
/** Require the vendor's linked render and vnode primitives, including its component factory. */
export function resolveComfyVueRenderRuntime(module, source) {
    const bindings = installedExports(source);
    if (!bindings ||
        !verifiedFunction(module, bindings, comfyRuntimeFunctionName.componentFactory, 2))
        return null;
    const render = verifiedFunction(module, bindings, comfyRuntimeFunctionName.render, 0);
    const h = verifiedFunction(module, bindings, comfyRuntimeFunctionName.createVNode, 3);
    if (!render || !h)
        return null;
    return {
        render: (vnode, target) => {
            render(vnode, target);
        },
        h: (component, props, children) => children === undefined ? h(component, props) : h(component, props, children),
    };
}
/** Require a single proven extraction function at the alias published by this chunk. */
export function resolveComfyNodeDataFunction(module, source) {
    const bindings = installedExports(source);
    return bindings ? verifiedFunction(module, bindings, comfyRuntimeFunctionName.nodeData, 1) : null;
}
/** Resolve only the installed zero-argument graph-wide scheduler. */
export function resolveComfySlotLayoutFunction(module, source) {
    const bindings = installedExports(source);
    return bindings
        ? verifiedFunction(module, bindings, comfyRuntimeFunctionName.slotLayout, 0)
        : null;
}
/** Recognize the one module that declares Comfy's node menu opener. */
export function declaresComfyNodeMenu(source) {
    return source.includes('function ' + comfyRuntimeFunctionName.nodeMenu + '(');
}
/** The event comes first on every Comfy. What follows names a field, in one argument or in two. */
export function resolveComfyNodeMenuFunction(module, source) {
    const bindings = installedExports(source);
    if (!bindings)
        return null;
    const { nodeMenu } = comfyRuntimeFunctionName;
    return (verifiedFunction(module, bindings, nodeMenu, 2) ??
        verifiedFunction(module, bindings, nodeMenu, 3));
}
/** Require the zero-argument scheduler to enumerate the installed layout's node ids. */
export function isGlobalSlotOwner(source) {
    const declaration = 'function ' + comfyRuntimeFunctionName.slotLayout + '()';
    const start = source.indexOf(declaration);
    if (start < 0 || source.lastIndexOf(declaration) !== start)
        return false;
    const body = source.slice(start, start + 512).split('}')[0];
    return !!body?.includes('.getNodeIds()') && body.includes('scheduleSlotLayoutSync(');
}
/** The converter extracts fields and graph identity from the node it receives. */
export function isNodeDataOwner(source) {
    const declaration = 'function ' + comfyRuntimeFunctionName.nodeData + '(';
    const start = source.indexOf(declaration);
    if (start < 0 || source.lastIndexOf(declaration) !== start)
        return false;
    const body = source.slice(start + declaration.length, start + 1024);
    const argument = /^([\w$]+)\)\{/.exec(body)?.[1];
    return !!argument && body.includes(argument + '.graph') && body.includes(argument + '.widgets');
}
