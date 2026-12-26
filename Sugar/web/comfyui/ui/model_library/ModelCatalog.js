//    SugarCubes - composable workflow units for ComfyUI
//    Copyright (C) 2026  Artificial Sweetener and contributors
//
//    This program is free software: you can redistribute it and/or modify
//    it under the terms of the GNU Affero General Public License as published by
//    the Free Software Foundation, either version 3 of the License, or
//    (at your option) any later version.
//
//    This program is distributed in the hope that it will be useful,
//    but WITHOUT ANY WARRANTY; without even the implied warranty of
//    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
//    GNU Affero General Public License for more details.
//
//    You should have received a copy of the GNU Affero General Public License
//    along with this program.  If not, see <https://www.gnu.org/licenses/>.
/** Validate the shared model-library catalog before presenting backend values. */
import { isRecord } from '../types/common.js';
import { decodeModelTraits } from './ModelTraits.js';
import { decodeModelRelationships } from './ModelRelationships.js';
/** Reject unknown schemas and invalid image addresses at the browser boundary. */
export function decodeModelCatalog(value) {
    if (!isRecord(value) ||
        value.schemaVersion !== 1 ||
        !Array.isArray(value.models) ||
        !Array.isArray(value.fieldContracts))
        throw new Error('Unsupported model catalog response.');
    if (typeof value.revision !== 'number' ||
        !Number.isSafeInteger(value.revision) ||
        value.revision < 0)
        throw new Error('Invalid model catalog revision.');
    const scan = isRecord(value.scan) ? value.scan : {};
    return {
        revision: value.revision,
        relationships: decodeModelRelationships(value.relationships),
        items: value.models.map(decodeItem),
        scanning: scan.status === 'queued' || scan.status === 'running',
        fieldContracts: value.fieldContracts.map((contract) => {
            if (!isRecord(contract))
                throw new Error('Invalid model field contract.');
            return {
                classType: text(contract.classType),
                inputName: text(contract.inputName),
                kind: text(contract.kind),
            };
        }),
    };
}
/** Preserve literal text and exact Comfy choices instead of coercing dynamic data. */
function decodeItem(value) {
    if (!isRecord(value) || !Array.isArray(value.thumbnails) || !Array.isArray(value.trainedWords))
        throw new Error('Invalid model catalog item.');
    return {
        ...(value.detectorAsset === undefined ? {} : { detectorAsset: text(value.detectorAsset) }),
        ...(typeof value.searchText === 'string' ? { searchText: value.searchText } : {}),
        ...(value.searchIndexed === true ? { searchIndexed: true } : {}),
        id: text(value.id),
        kind: text(value.kind),
        value: text(value.value),
        ...(value.aliases === undefined ? {} : { aliases: decodeTags(value.aliases) }),
        rootId: text(value.rootId),
        relativePath: text(value.relativePath),
        folder: text(value.folder),
        title: text(value.title),
        version: text(value.version),
        baseModel: text(value.baseModel),
        versionCount: decodeVersionCount(value.versionCount),
        architecture: decodeArchitecture(value.architecture),
        traits: decodeModelTraits(value.traits),
        provider: text(value.provider),
        providerUrl: text(value.providerUrl),
        providerModelId: value.providerModelId === undefined ? '' : text(value.providerModelId),
        providerVersionId: value.providerVersionId === undefined ? '' : text(value.providerVersionId),
        providerLinks: decodeProviderLinks(value.providerLinks),
        description: text(value.description),
        trainedWords: value.trainedWords.map(text),
        tags: value.tags === undefined ? [] : decodeTags(value.tags),
        thumbnails: value.thumbnails.map(decodeThumbnail),
        image: decodeCardImage(value.image, value.thumbnails.length > 0),
    };
}
const IMAGE_STATES = [
    'ready',
    'pending',
    'retrying',
    'filtered',
    'not_found',
    'none',
];
/** Accept catalogs without card states, reading them as an image or as no image. */
function decodeCardImage(value, pictured) {
    if (value === undefined)
        return { state: pictured ? 'ready' : 'none', blurred: false, reveal: [] };
    if (!isRecord(value) ||
        typeof value.blurred !== 'boolean' ||
        !Array.isArray(value.reveal) ||
        !IMAGE_STATES.some((state) => state === value.state))
        throw new Error('Invalid model card image.');
    return {
        state: value.state,
        blurred: value.blurred,
        reveal: value.reveal.map(decodeThumbnail),
    };
}
/** Validate a change answer before any of it reaches the held catalog. */
export function decodeModelCatalogUpdate(value) {
    if (!isRecord(value) ||
        value.schemaVersion !== 1 ||
        typeof value.revision !== 'number' ||
        !Number.isSafeInteger(value.revision) ||
        value.revision < 0)
        throw new Error('Invalid model catalog update response.');
    if (value.models === undefined)
        return { revision: value.revision, changes: null };
    if (!Array.isArray(value.models) || !Array.isArray(value.removed))
        throw new Error('Invalid model catalog changes.');
    return {
        revision: value.revision,
        changes: {
            revision: value.revision,
            items: value.models.map(decodeItem),
            removed: value.removed.map(text),
        },
    };
}
/**
 * Apply the models a change names to the catalog it follows. Every other entry stays the same
 * object, so consumers redo nothing for them. A change at or before the held revision is
 * already applied and returns the held catalog itself.
 */
export function applyModelCatalogChanges(held, changes) {
    if (changes.revision <= held.revision)
        return held;
    const removed = new Set(changes.removed);
    const changed = new Map(changes.items.map((item) => [item.id, item]));
    const items = held.items
        .filter((item) => !removed.has(item.id))
        .map((item) => {
        const next = changed.get(item.id);
        changed.delete(item.id);
        return next ?? item;
    });
    return continueModelCatalog(held, {
        ...held,
        revision: changes.revision,
        items: [...items, ...changed.values()],
    });
}
/** Validate additive tensor evidence while preserving older public catalog payloads. */
function decodeArchitecture(value) {
    if (value === undefined || value === null)
        return null;
    if (!isRecord(value))
        throw new Error('Invalid model architecture evidence.');
    const { source, layout, variant, conversionTarget, conversionNeeded } = value;
    if (source !== 'comfy_tensor_shapes' &&
        source !== 'lora_tensor_shapes' &&
        source !== 'lora_header_metadata')
        throw new Error('Invalid model architecture evidence.');
    const base = text(value.base);
    const comfyClass = text(value.comfyClass);
    if (!base.trim() || (source === 'comfy_tensor_shapes' && !comfyClass.trim()))
        throw new Error('Invalid model architecture label.');
    if (((conversionNeeded !== undefined || conversionTarget !== undefined) &&
        (typeof conversionNeeded !== 'boolean' ||
            conversionTarget !== 'anima-2.9b' ||
            source !== 'lora_tensor_shapes' ||
            base !== 'Anima')) ||
        (layout !== undefined && typeof layout !== 'string') ||
        (variant !== undefined && typeof variant !== 'string'))
        throw new Error('Invalid LoRA version evidence.');
    return {
        base,
        comfyClass,
        source,
        ...(layout ? { layout } : {}),
        ...(variant ? { variant } : {}),
        ...(typeof conversionNeeded === 'boolean'
            ? { conversionTarget: 'anima-2.9b', conversionNeeded }
            : {}),
    };
}
/** Preserve unknown history while rejecting malformed prepared version counts. */
function decodeVersionCount(value) {
    if (value === undefined || value === null)
        return null;
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
        throw new Error('Invalid model version count.');
    return value;
}
/** Accept older catalogs while validating additive family-discovery metadata. */
function decodeTags(value) {
    if (!Array.isArray(value))
        throw new Error('Invalid model tags.');
    return value.map(text);
}
/** Accept the additive public schema while rejecting malformed association arrays. */
function decodeProviderLinks(value) {
    if (value === undefined)
        return [];
    if (!Array.isArray(value) || value.length > 16)
        throw new Error('Invalid model provider links.');
    return value.map((item) => {
        if (!isRecord(item))
            throw new Error('Invalid model provider link.');
        return {
            providerId: text(item.providerId),
            providerName: text(item.providerName),
            modelId: text(item.modelId),
            versionId: text(item.versionId),
            modelPageUrl: text(item.modelPageUrl),
        };
    });
}
/** Admit only the library's immutable image endpoint and known tile geometry. */
function decodeThumbnail(value) {
    if (!isRecord(value) || (value.role !== 'standard' && value.role !== 'banner'))
        throw new Error('Invalid model thumbnail reference.');
    const assetId = text(value.assetId);
    const width = value.width;
    const height = value.height;
    if (!/^[a-f0-9]{64}$/.test(assetId) ||
        typeof width !== 'number' ||
        typeof height !== 'number' ||
        !Number.isSafeInteger(width) ||
        !Number.isSafeInteger(height) ||
        width <= 0 ||
        height <= 0)
        throw new Error('Invalid model thumbnail dimensions or identity.');
    const url = `/sugarcubes/v1/models/assets/${assetId}`;
    if (value.url !== url)
        throw new Error('Invalid model thumbnail URL.');
    return { assetId, role: value.role, width, height, url: '/api' + url };
}
/** Narrow untrusted labels without treating their contents as markup. */
function text(value) {
    if (typeof value !== 'string')
        throw new Error('Expected model catalog text.');
    return value;
}
/**
 * Carry everything a new catalog generation left unchanged over from the one it replaces.
 *
 * The library republishes the whole catalog for a change to any one model. Every consumer reads
 * this one snapshot, so an entry that did not change stays the same object, and `items` stays the
 * same array when no entry changed: consumers compare identities and redo nothing for the rest.
 * The revision always advances, because the change subscription follows it.
 */
export function continueModelCatalog(previous, next) {
    if (!previous)
        return next;
    const same = (before, after) => JSON.stringify(before) === JSON.stringify(after);
    const known = new Map(previous.items.map((item) => [item.id, item]));
    let unchanged = previous.items.length === next.items.length;
    const items = next.items.map((item, index) => {
        const before = known.get(item.id);
        const kept = before && same(before, item) ? before : item;
        if (kept !== previous.items[index])
            unchanged = false;
        return kept;
    });
    return {
        ...next,
        items: unchanged ? previous.items : items,
        fieldContracts: same(previous.fieldContracts, next.fieldContracts)
            ? previous.fieldContracts
            : next.fieldContracts,
        ...(previous.relationships !== undefined &&
            same(previous.relationships, next.relationships ?? null)
            ? { relationships: previous.relationships }
            : {}),
    };
}
/** The size a model's banner is asked for, by a field and by a prompt's LoRA chip alike. */
export const MODEL_BANNER_SIZE = 768;
/**
 * The one rule for which of a model's prepared images a surface shows: the smallest of the wanted
 * role that is large enough for its destination, without decoding originals.
 */
export function chooseModelThumbnail(item, role, size) {
    const candidates = item.thumbnails
        .filter((image) => image.role === role)
        .sort((left, right) => Math.max(left.width, left.height) - Math.max(right.width, right.height));
    return (candidates.find((image) => Math.max(image.width, image.height) >= size) ??
        candidates.at(-1) ??
        null);
}
/** Whether two snapshots list the same model files in the same state of discovery. */
export function sameModelFiles(left, right) {
    if (left.items === right.items)
        return true;
    if (left.items.length !== right.items.length)
        return false;
    const available = new Map(left.items.map((item) => [item.id, item]));
    return right.items.every((item) => {
        const before = available.get(item.id);
        return (before?.kind === item.kind &&
            before.value === item.value &&
            (before.aliases?.length ?? 0) === (item.aliases?.length ?? 0) &&
            (item.aliases ?? []).every((alias, index) => alias === before.aliases?.[index]));
    });
}
