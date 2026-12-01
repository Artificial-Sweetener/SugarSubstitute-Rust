/** Validate the initial capability and resolve its current hook chain at invocation. */
export function requireLiveGraphMethod(owner, name) {
    if (typeof owner[name] !== 'function')
        throw new TypeError(`LGraph.${name} is unavailable.`);
    return (...args) => {
        const method = owner[name];
        if (typeof method !== 'function')
            throw new TypeError(`LGraph.${name} is unavailable.`);
        return Reflect.apply(method, owner, args);
    };
}
