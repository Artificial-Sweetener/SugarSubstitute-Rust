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
/** Resolve exact Comfy dropdown choices into searchable model presentation. */
import type { ModelCatalogItem } from './ModelCatalog.js';

/** Retain every host option in its order, including sentinels and files without metadata. */
export function modelPickerChoices(
  items: readonly ModelCatalogItem[],
  kind: string,
  options: readonly string[],
  optionLabel?: (value: string) => string,
): readonly ModelCatalogItem[] {
  const available = new Map(
    items
      .filter((item) => item.kind === kind)
      .flatMap((item) => [
        [item.value, item] as const,
        ...(item.aliases ?? []).map((alias) => [alias, { ...item, value: alias }] as const),
      ]),
  );
  return options.map(
    (value) => available.get(value) ?? literalModelChoice(kind, value, optionLabel?.(value)),
  );
}

/** Present labeled host references at the root without interpreting opaque identifiers as paths. */
function literalModelChoice(kind: string, value: string, label?: string): ModelCatalogItem {
  const path = value.replaceAll('\\', '/');
  const filename = path.split('/').at(-1) ?? path;
  const labeled = Boolean(label && label !== value);
  return {
    id: `literal:${kind}:${value}`,
    kind,
    value,
    rootId: '',
    relativePath: labeled ? '' : path,
    folder: !labeled && path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '',
    title:
      label && label !== value
        ? label
        : filename.replace(/\.(?:safetensors|ckpt|pt|pth|bin|gguf)$/i, ''),
    version: '',
    baseModel: '',
    provider: '',
    providerUrl: '',
    providerModelId: '',
    providerVersionId: '',
    providerLinks: [],
    description: '',
    trainedWords: [],
    thumbnails: [],
  };
}

/** The fields that identify an installed model in a search and invalidate its search entry. */
export function modelSearchFields(item: ModelCatalogItem): readonly string[] {
  return [
    item.title,
    item.version,
    item.value,
    ...(item.aliases ?? []),
    item.relativePath,
    item.folder,
    item.baseModel,
    item.traits?.familyName ?? '',
    ...item.trainedWords,
    ...(item.tags ?? []),
  ];
}

/** Normalize the same literal search terms for every model selection surface. */
export function modelSearchTerms(query: string): readonly string[] {
  return query.trim().replaceAll('\\', '/').toLowerCase().split(/\s+/).filter(Boolean);
}

/** Old hosts and literal choices have no persisted search row. Cache their projection by immutable identity. */
const projected = new WeakMap<ModelCatalogItem, string>();
/** Use the shared search row where the catalog supplies one. */
export function modelSearchText(item: ModelCatalogItem): string {
  if (item.searchText !== undefined) return item.searchText;
  let text = projected.get(item);
  if (text === undefined) {
    text = modelSearchFields(item).join(' ').replaceAll('\\', '/').toLowerCase();
    projected.set(item, text);
  }
  return text;
}

/** A search row matches when it contains every term, in the page and in the search worker alike. */
export function searchTextMatches(text: string, terms: readonly string[]): boolean {
  return terms.every((term) => text.includes(term));
}

/** Match all terms against the same projection in every catalog surface. */
export function modelMatchesSearch(item: ModelCatalogItem, query: string): boolean {
  return searchTextMatches(modelSearchText(item), modelSearchTerms(query));
}

/** A folder holds its own models and those of every folder beneath it; no folder holds all. */
export function modelInFolder(item: ModelCatalogItem, folder: string): boolean {
  return folder === '' || item.folder === folder || item.folder.startsWith(`${folder}/`);
}

/** Filter within the active folder using the catalog's searchable labels. */
export function filterModelChoices(
  items: readonly ModelCatalogItem[],
  query: string,
  folder: string,
): readonly ModelCatalogItem[] {
  const terms = modelSearchTerms(query);
  return items.filter(
    (item) => modelInFolder(item, folder) && searchTextMatches(modelSearchText(item), terms),
  );
}

/** Order two names as people read them: case folded first, then exactly, so ties stay stable. */
function compareNames(left: string, right: string): number {
  const folded = left.toLowerCase();
  const other = right.toLowerCase();
  if (folded !== other) return folded < other ? -1 : 1;
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/**
 * Order models by the name the picker shows, then by their path.
 *
 * The catalog arrives in file-path order, but each card is titled with the model's page name (or
 * its file name where it has none). Prompt completion and the Python application list LoRAs by
 * that shown name, case folded, with the path breaking ties, so choosing from the catalog does the
 * same. A workflow field instead keeps the order of ComfyUI's own list.
 */
export function orderModelsByTitle(
  items: readonly ModelCatalogItem[],
): readonly ModelCatalogItem[] {
  return [...items].sort(
    (left, right) => compareNames(left.title, right.title) || compareNames(left.value, right.value),
  );
}

/** Return immediate child folders without maintaining a second mutable folder index. */
export function modelChoiceFolders(
  items: readonly ModelCatalogItem[],
  folder: string,
): readonly string[] {
  const prefix = folder ? `${folder}/` : '';
  const children = new Set<string>();
  for (const item of items) {
    if (!item.folder.startsWith(prefix)) continue;
    const child = item.folder.slice(prefix.length).split('/')[0];
    if (child) children.add(`${prefix}${child}`);
  }
  return [...children].sort(compareNames);
}
