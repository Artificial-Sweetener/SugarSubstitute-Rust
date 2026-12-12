const UNAVAILABLE = Object.freeze({ kind: 'failed', reason: 'unavailable' });
/** The outcome every source reports when it cannot read notes now. */
export function unavailableNotes() {
    return UNAVAILABLE;
}
const RELEASE = /^(\d{1,9})\.(\d{1,9})\.(\d{1,9})(?:-([a-z0-9-]+(?:\.[a-z0-9-]+)*))?$/;
/**
 * Order two release tokens: numeric `major.minor.patch`, a release after its own prereleases.
 *
 * @returns A negative number, zero or a positive number, or null when either is not a version.
 */
export function compareReleaseVersions(left, right) {
    if (left.length > 64 || right.length > 64)
        return null;
    const a = RELEASE.exec(left);
    const b = RELEASE.exec(right);
    if (!a || !b)
        return null;
    for (const index of [1, 2, 3]) {
        const difference = Number(a[index]) - Number(b[index]);
        if (difference !== 0)
            return difference;
    }
    const [preA, preB] = [a[4], b[4]];
    if (preA === preB)
        return 0;
    if (preA === undefined)
        return 1;
    if (preB === undefined)
        return -1;
    const first = preA.split('.');
    const second = preB.split('.');
    for (const [index, part] of first.entries()) {
        const other = second[index];
        if (other === undefined)
            return 1;
        if (part === other)
            continue;
        const numeric = /^\d+$/.test(part);
        const otherNumeric = /^\d+$/.test(other);
        if (numeric !== otherNumeric)
            return numeric ? -1 : 1;
        if (!numeric)
            return part < other ? -1 : 1;
        const difference = BigInt(part) - BigInt(other);
        if (difference !== BigInt(0))
            return difference < BigInt(0) ? -1 : 1;
    }
    return first.length - second.length;
}
