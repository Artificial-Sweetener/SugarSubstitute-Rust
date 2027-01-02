import { commonFieldDomain } from './FieldCompatibility.js';
import { linkedFieldMembers, resolveRelations } from './RelationResolver.js';
/** Advance globals and linked masters once, reporting whether the detached state needs saving. */
export function advanceSharedSeeds(fields, nodes, groups, state, step) {
    let changed = false;
    for (const group of groups) {
        if (!group.enabled || group.members[0]?.semantic !== 'seed')
            continue;
        const override = state.overrides[group.key];
        if (!override)
            continue;
        const next = advanceSeed(group.domain, group.value, group.seedMode, step);
        if (next === override.value)
            continue;
        override.value = next;
        changed = true;
    }
    const resolved = resolveRelations(fields, nodes, state, groups);
    for (const item of resolved) {
        if (item.field.semantic !== 'seed' || item.override || item.source)
            continue;
        const members = linkedFieldMembers(item.field.id, fields, nodes, state);
        if (members.length < 2)
            continue;
        const mode = state.localSeedModes[item.field.id] ?? item.field.seedMode ?? 'fixed';
        const next = advanceSeed(commonFieldDomain(members), item.value, mode, step);
        if (next === state.locals[item.field.id])
            continue;
        state.locals[item.field.id] = next;
        changed = true;
    }
    return changed;
}
/**
 * Give one shared seed its next value by the host's rule, so a shared seed and an unshared one
 * are rolled and stepped identically.
 *
 * A seed beyond a page number's exact range was not rolled here: it came from an image or was
 * typed. One step from it cannot be held, so stepping leaves it as it is.
 */
function advanceSeed(domain, current, mode, step) {
    if (domain?.kind !== 'number' || typeof current !== 'number' || mode === 'fixed')
        return current;
    if (mode !== 'randomize' && !Number.isSafeInteger(current))
        return current;
    return step(domain, current, mode);
}
