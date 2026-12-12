/** Match exact width/height suffixes without joining unrelated source and target fields. */
export function inferDimensionPairs(names) {
    const candidates = new Map();
    for (const name of names) {
        const match = /^(?:(.+)_)?(width|height)$/.exec(name);
        if (!match)
            continue;
        const stem = match[1] ?? '';
        const side = match[2] === 'width' ? 'width' : 'height';
        const candidate = candidates.get(stem) ?? {};
        candidate[side] ??= name;
        candidates.set(stem, candidate);
    }
    return [...candidates].flatMap(([stem, pair]) => pair.width && pair.height ? [{ stem, width: pair.width, height: pair.height }] : []);
}
