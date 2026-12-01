const hostKey = 'sc-panel-host';
const sessionKey = 'sc-panel-session';
const transportKey = 'sc-panel-transport';
/** A route may explicitly require native delivery or let the installed bridge decide. */
export function panelTransportPreference(search) {
    const query = new URLSearchParams(search);
    const kind = query.get(transportKey);
    if (query.getAll(transportKey).length > 1 || (kind !== null && kind !== 'native'))
        return 'invalid';
    return kind === 'native' ? 'native' : 'automatic';
}
/** A native bridge may supply identity after Comfy removes every panel parameter from its route. */
export function panelNavigation(search, injected) {
    let query = new URLSearchParams(search);
    if (injected &&
        ![hostKey, sessionKey, transportKey].some((key) => query.has(key)) &&
        typeof injected.host === 'string' &&
        typeof injected.session === 'string')
        query = new URLSearchParams({ [hostKey]: injected.host, [sessionKey]: injected.session });
    const host = query.get(hostKey);
    const session = query.get(sessionKey);
    if (!host ||
        !session ||
        !/^[a-zA-Z0-9._-]{1,128}(?![\s\S])/.test(host) ||
        !/^[a-zA-Z0-9-]{16,80}(?![\s\S])/.test(session) ||
        query.getAll(hostKey).length !== 1 ||
        query.getAll(sessionKey).length !== 1)
        return null;
    return { host, session };
}
