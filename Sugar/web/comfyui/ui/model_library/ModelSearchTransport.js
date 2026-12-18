import { isRecord } from '../types/common.js';
const SURFACES = new Set(['inline', 'chooser', 'field']);
function isSurface(value) {
    return SURFACES.has(value);
}
function isStrings(value) {
    return Array.isArray(value) && value.every((item) => typeof item === 'string');
}
function isSearchRow(value) {
    return (isRecord(value) &&
        typeof value.id === 'string' &&
        typeof value.value === 'string' &&
        typeof value.title === 'string' &&
        typeof value.text === 'string');
}
/** Admit a worker request independently of the browser's untyped message event. */
export function readModelSearchRequest(value) {
    if (isRecord(value)) {
        const { surface, changed, order, terms, candidates } = value;
        if (isSurface(surface)) {
            if (Array.isArray(changed) &&
                changed.every(isSearchRow) &&
                (order === undefined || isStrings(order)))
                return { surface, changed, ...(order === undefined ? {} : { order }) };
            if (isStrings(terms) && (candidates === null || isStrings(candidates)))
                return { surface, terms, candidates };
        }
    }
    throw new Error('Invalid model search request.');
}
