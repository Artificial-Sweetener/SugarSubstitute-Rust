const pending = new Map();
/** Return the installed parent only while this operation evaluates its own temporary URL. */
export function projectionOwner(url, load) {
    const lease = pending.get(url);
    return lease?.load === load ? lease.owner : undefined;
}
/** Evaluate one validated projection and revoke it on either outcome. */
export async function importProjection(owner, source, load) {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    if (pending.has(url))
        throw new Error('Duplicate Comfy projection URL.');
    pending.set(url, { owner, load });
    try {
        return await load(url);
    }
    finally {
        pending.delete(url);
        URL.revokeObjectURL(url);
    }
}
