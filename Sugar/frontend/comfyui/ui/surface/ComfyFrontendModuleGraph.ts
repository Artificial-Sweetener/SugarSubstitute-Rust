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
/** Traverse Comfy's installed same-origin frontend module graph by capability. */

import { ComfyRuntimeAssetUnavailableError } from './ComfyRuntimeAssetRequest.js';

/** Report an installed Comfy runtime that no longer matches the guarded contract. */
export class NativeRendererCompatibilityError extends Error {
  /** Create a compatibility failure with actionable boundary context. */
  constructor(message: string) {
    super(message);
    this.name = 'NativeRendererCompatibilityError';
  }
}

const vendorPrefixes = { vue: 'vendor-vue-core-', primeVue: 'vendor-primevue-' } as const;
const vendorUrlPattern = (prefix: string): RegExp =>
  new RegExp('/' + prefix + '[^/?]+\\.js(?:\\?.*)?$');
const vendorUrls = {
  vue: vendorUrlPattern(vendorPrefixes.vue),
  primeVue: vendorUrlPattern(vendorPrefixes.primeVue),
};

/** Recognize a complete, case-sensitive installed Vue or PrimeVue module URL, including its query. */
export function isComfyVendorModule(url: string, vendor: keyof typeof vendorUrls): boolean {
  return vendorUrls[vendor].test(url);
}

const ENTRY_PATTERN = /\/assets\/index-[^/?]+\.js(?:\?.*)?$/;
const RELATIVE_JAVASCRIPT_REFERENCE_PATTERN = /(["'`])(\.\/[^"'`?#]+\.js(?:\?[^"'`]*)?)\1/g;
const MAXIMUM_FETCHED_MODULE_COUNT = 12;
const MAXIMUM_LINKS = 1024;
const MAXIMUM_MODULE_DEPTH = 4;

export type ComfyRuntimeTextFetcher = (url: string) => Promise<string>;

export interface ComfyFrontendModule {
  url: string;
  source: string;
  /** Names imported by the selected operation from this direct dependency. */
  importedNames?: ReadonlySet<string>;
}

export interface ComfyFrontendModuleRequirement {
  key: string;
  required?: boolean;
  /** Name a module that decides this capability: once a chunk refers to it, it is read next. */
  decidedBy?(url: string): boolean;
  matches(module: ComfyFrontendModule): boolean;
}

export interface ComfyFrontendModuleDiscovery {
  entry: string;
  modules: ReadonlyMap<string, ComfyFrontendModule>;
}

interface PendingModule {
  depth: number;
  priority: number;
  url: string;
}

/** Find the active Comfy entry script without depending on a build hash. */
export function findComfyFrontendEntry(documentRef: Document): string | null {
  const sources = new Set(
    Array.from(documentRef.scripts, (script) => script.src).filter((source) =>
      ENTRY_PATTERN.test(source),
    ),
  );
  const [entry] = sources;
  return sources.size === 1 && entry ? entry : null;
}

/** Traverse installed modules until every requested semantic capability is found. */
export async function discoverComfyFrontendModules(
  documentRef: Document,
  requirements: readonly ComfyFrontendModuleRequirement[],
  fetchText: ComfyRuntimeTextFetcher,
): Promise<ComfyFrontendModuleDiscovery> {
  const entry = findComfyFrontendEntry(documentRef);
  if (!entry) throw new Error('Comfy entry module was not found.');
  const pending: PendingModule[] = [{ depth: 0, priority: Number.MAX_SAFE_INTEGER, url: entry }];
  const queued = new Set<string>([entry]);
  const visited = new Set<string>();
  const modules = new Map<string, ComfyFrontendModule>();

  while (pending.length > 0 && !hasEveryRequiredModule(requirements, modules)) {
    pending.sort(comparePendingModules);
    const candidate = pending.shift();
    if (!candidate || visited.has(candidate.url)) continue;
    if (visited.size >= MAXIMUM_FETCHED_MODULE_COUNT) {
      throw new Error('Comfy frontend module discovery exceeded its bounded fetch count.');
    }
    visited.add(candidate.url);
    const source = await fetchText(candidate.url);
    const module = { url: candidate.url, source };
    for (const requirement of requirements) {
      if (!modules.has(requirement.key) && requirement.matches(module)) {
        modules.set(requirement.key, module);
      }
    }
    if (hasEveryRequiredModule(requirements, modules) || candidate.depth >= MAXIMUM_MODULE_DEPTH) {
      continue;
    }
    for (const url of discoverReferencedModuleUrls(source, candidate.url)) {
      if (visited.has(url) || queued.has(url)) continue;
      if (queued.size >= MAXIMUM_LINKS)
        throw new Error('Comfy frontend graph link limit exceeded.');
      queued.add(url);
      pending.push({
        depth: candidate.depth + 1,
        priority: requirements.some((requirement) => requirement.decidedBy?.(url))
          ? Number.MAX_SAFE_INTEGER
          : modulePriority(url),
        url,
      });
    }
  }

  for (const module of modules.values()) verifyAdvertisedOwner(module, queued);
  return { entry, modules };
}

/** Distinct revisions of one advertised owner are ambiguous, even if one would finish first. */
function verifyAdvertisedOwner(module: ComfyFrontendModule, queued: ReadonlySet<string>): void {
  const family = (url: string) => {
    if (isComfyVendorModule(url, 'vue')) return 'vue';
    if (isComfyVendorModule(url, 'primeVue')) return 'primeVue';
    const control =
      /\/(AppSingleSelect|SingleSelect|TagsInputItemText|TagEditor)-[\w-]+\.js(?:\?.*)?$/.exec(url);
    if (control?.[1]) return control[1];
    if (/\/GraphView-[\w.-]+\.js(?:\?.*)?$/.test(url)) return 'graph';
    return null;
  };
  const role = family(module.url);
  if (!role) return;
  for (const candidate of queued) {
    if (candidate !== module.url && family(candidate) === role)
      throw new Error('Comfy advertises multiple revisions of the same runtime owner.');
  }
}

const STATIC_IMPORT_PATTERN = /\bimport\s*\{([^{}]*)\}\s*from\s*(["'`])(\.\/[\w.-]+\.js)\2/g;

/** Match a local name to the declared export of the selected dependency. */
export function hasInstalledImport(
  graphView: ComfyFrontendModule,
  dependency: ComfyFrontendModule,
  exported: string,
  local: string,
): boolean {
  const owners = new Set<string>();
  for (const match of graphView.source.matchAll(STATIC_IMPORT_PATTERN)) {
    if (!match[1] || !match[3]) continue;
    for (const item of match[1].split(',')) {
      const [name, alias] = item.trim().split(/\s+as\s+/);
      if ((alias ?? name) !== local) continue;
      if (name !== exported) return false;
      owners.add(new URL(match[3], graphView.url).href);
    }
  }
  return owners.size === 1 && owners.has(dependency.url);
}

/** Resolve the static imports used by a particular operation, irrespective of chunk order. */
function importedOwners(
  module: ComfyFrontendModule,
  names: ReadonlySet<string>,
): Map<string, Set<string>> {
  const urls = new Map<string, Set<string>>();
  for (const match of module.source.matchAll(STATIC_IMPORT_PATTERN)) {
    if (!match[1] || !match[3]) continue;
    for (const binding of match[1].split(',')) {
      const [exported, alias] = binding.trim().split(/\s+as\s+/);
      if (!exported || !names.has(alias ?? exported)) continue;
      const owner = new URL(match[3], module.url).href;
      const references = urls.get(owner) ?? new Set<string>();
      references.add(exported);
      urls.set(owner, references);
    }
  }
  if (urls.size > 4) throw new Error('Comfy frontend has too many candidate imports.');
  return urls;
}

/** Require a complete answer from the selected children before accepting a unique owner. */
export async function findComfyFrontendModuleNear(
  moduleUrl: string,
  matches: (module: ComfyFrontendModule) => boolean,
  fetchText: ComfyRuntimeTextFetcher,
  bindings: (source: string) => ReadonlySet<string>,
): Promise<ComfyFrontendModule | null> {
  const near = { url: moduleUrl, source: await fetchText(moduleUrl) };
  if (matches(near)) return near;
  const urls = importedOwners(near, bindings(near.source));
  urls.delete(moduleUrl);
  const children = await Promise.all(
    [...urls].map(async ([url, importedNames]) => ({
      url,
      importedNames,
      source: await fetchText(url),
    })),
  );
  const candidates = children.filter(matches);
  if (candidates.length > 1) throw new Error('Comfy frontend module ownership is ambiguous.');
  return candidates[0] ?? null;
}

/** Return whether discovery has satisfied every non-optional capability. */
function hasEveryRequiredModule(
  requirements: readonly ComfyFrontendModuleRequirement[],
  modules: ReadonlyMap<string, ComfyFrontendModule>,
): boolean {
  return requirements.every(
    (requirement) => requirement.required === false || modules.has(requirement.key),
  );
}

/** Resolve every quoted relative JavaScript dependency without executing module code. */
export function discoverReferencedModuleUrls(source: string, moduleUrl: string): string[] {
  let count = 0;
  const urls = new Set<string>();
  for (const match of source.matchAll(RELATIVE_JAVASCRIPT_REFERENCE_PATTERN)) {
    const reference = match[2];
    if (!reference) continue;
    if (++count > MAXIMUM_LINKS) throw new Error('Comfy frontend module link limit exceeded.');
    if (/^\.\/[\w.-]{1,160}\.js(?:\?(?:rev|v)=[\w.-]+)?$/.test(reference))
      urls.add(new URL(reference, moduleUrl).href);
  }
  return [...urls];
}

/** Prefer known composition roots while retaining exhaustive bounded traversal as fallback. */
function modulePriority(url: string): number {
  const filename = new URL(url).pathname.split('/').pop() ?? '';
  if (/GraphView-/i.test(filename)) return 500;
  if (/settingStore-|dialogService-/i.test(filename)) return 400;
  if (/SingleSelect-|TagsInput|TagEditor-/.test(filename)) return 350;
  const lowerName = filename.toLowerCase();
  if (lowerName.includes(vendorPrefixes.vue)) return 301;
  if (lowerName.includes(vendorPrefixes.primeVue)) return 300;
  if (/main-/i.test(filename)) return 200;
  if (filename.startsWith('useConflictDetection-')) return 175;
  return 0;
}

/** Sort highest-value modules first while retaining stable shallow traversal. */
function comparePendingModules(left: PendingModule, right: PendingModule): number {
  return (
    right.priority - left.priority || left.depth - right.depth || left.url.localeCompare(right.url)
  );
}

const RELATIVE_MODULE_SPECIFIER_PATTERN = /((?:from|import)\s*(?:\(\s*)?)(["'`])\.\/([^"'`]+)\2/g;
const RELATIVE_ASSET_URL_PATTERN = /new URL\((["'`])([^"'`]+)\1,\s*import\.meta\.url\)/g;

const MODULE_ADDRESS =
  /(?:\bimport\s*\(\s*|(?:^|[;\n])\s*import\s*|\}\s*from\s*|\b(?:import|export)\s*(?:[\w$]+|\*(?:\s+as\s+[\w$]+)?)\s+from\s*)(["'`])([^"'`]+)\1/g;
const DYNAMIC_IMPORT = /\bimport\s*\(\s*/g;
const CHUNK_LITERAL = /^(["'`])\.\/[\w.-]{1,160}\.js(?:\?(?:v|rev)=[\w.-]+)?\1\s*\)/;

/** The copied renderer never owns Comfy's extension loader. Leave the original module alone. */
function rendererSource(source: string): string {
  const renderer = source.replace(
    /\bimport\((?:[\w$]{1,96}\.fileURL\(e\)|e)\)/g,
    'Promise.reject(new Error("Extension loading belongs to Comfy."))',
  );
  for (const match of renderer.matchAll(DYNAMIC_IMPORT)) {
    const start = match.index + match[0].length;
    if (!CHUNK_LITERAL.test(renderer.slice(start, start + 256)))
      throw new Error('Comfy renderer contains an unsupported dynamic import.');
  }
  if (/\b(?:import|from)\s*\/[*/]/.test(renderer))
    throw new Error('Comfy renderer contains an unrecognized import.');
  for (const match of renderer.matchAll(MODULE_ADDRESS)) {
    if (!match[2] || !/^\.[/][\w.-]{1,160}\.js(?:\?(?:v|rev)=[\w.-]+)?$/.test(match[2]))
      throw new Error('Comfy module contains an unsupported import address.');
  }
  return renderer;
}

/** Resolve imports and module-relative assets before executing an installed chunk as a blob. */
export function resolveComfyModuleReferences(source: string, moduleUrl: string): string {
  source = rendererSource(source);
  return (
    source
      .replace(
        RELATIVE_MODULE_SPECIFIER_PATTERN,
        (_match, prefix: string, quote: string, relativePath: string) =>
          `${prefix}${quote}${new URL(relativePath, moduleUrl).href}${quote}`,
      )
      .replace(
        RELATIVE_ASSET_URL_PATTERN,
        (_match, _quote: string, relativePath: string) =>
          `new URL(${JSON.stringify(new URL(relativePath, moduleUrl).href)})`,
      )
      // Comfy 1.57 resolves its lazily loaded chunks against the importing module's address.
      .replaceAll('import.meta.url', JSON.stringify(moduleUrl))
  );
}

/** Translate generic graph-discovery failures into the renderer compatibility contract. */
export async function discoverModules(
  documentRef: Document,
  fetchText: ComfyRuntimeTextFetcher,
  requirements: readonly ComfyFrontendModuleRequirement[],
): Promise<ComfyFrontendModuleDiscovery> {
  try {
    const discovery = await discoverComfyFrontendModules(documentRef, requirements, fetchText);
    const missing = requirements
      .filter((requirement) => requirement.required !== false)
      .map((requirement) => requirement.key)
      .filter((key) => !discovery.modules.has(key));
    if (missing.length > 0) {
      throw new NativeRendererCompatibilityError(
        `Comfy native renderer is missing capabilities: ${missing.join(', ')}.`,
      );
    }
    return discovery;
  } catch (error: unknown) {
    if (
      error instanceof NativeRendererCompatibilityError ||
      error instanceof ComfyRuntimeAssetUnavailableError
    )
      throw error;
    throw new NativeRendererCompatibilityError(
      error instanceof Error ? error.message : 'Comfy frontend module discovery failed.',
    );
  }
}

/** Require one capability match after a successful bounded discovery. */
export function requireModule(
  modules: ReadonlyMap<string, ComfyFrontendModule>,
  key: string,
): ComfyFrontendModule {
  const module = modules.get(key);
  if (!module) {
    throw new NativeRendererCompatibilityError(`Comfy runtime capability '${key}' was not found.`);
  }
  return module;
}
