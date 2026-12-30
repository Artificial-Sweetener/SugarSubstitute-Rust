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
/** Match each Settings control to the installed constructor, its own export and public props. */
import {
  comfyVueComponent as role,
  matchesComfyPrimeComponent,
  matchesComfyVueComponent,
} from '../core/ComfyVueComponents.js';
import { isRecord, type UnknownRecord } from '../types/common.js';
import {
  discoverModules,
  hasInstalledImport,
  isComfyVendorModule,
  NativeRendererCompatibilityError,
  requireModule,
  type ComfyFrontendModule,
} from './ComfyFrontendModuleGraph.js';
import { comfyRuntimeDiscovery } from './ComfyRuntimeDiscovery.js';
import { comfyVueFactoryExport, installedExports } from './ComfyRuntimeFunctions.js';
import {
  installedImporter,
  type RuntimeTextFetcher,
  type RuntimeModuleImporter,
} from './ComfyRuntimeModuleLoader.js';

const DEFINITIONS =
  /(?<![\w$])([\w$]{1,96})=([\w$]{1,96})\(\{(?:inheritAttrs:!1,)?__name:[`"']([\w$]{1,96})[`"'],props:/g;
const PRIME_DEFINITIONS =
  /(?<![\w$])([\w$]{1,96})=\{name:[`"']([\w$]{1,96})[`"'],extends:[\w$]{1,96},/g;

function incompatible(name: string): never {
  throw new NativeRendererCompatibilityError(
    'Cannot verify the installed Settings component ' + name + '.',
  );
}

/** A local declaration can be private even when a wrapper from the same source is exported. */
function advertisedComponents(
  module: ComfyFrontendModule,
  vendor: ComfyFrontendModule,
  names: readonly string[],
  prime: boolean,
) {
  const factory = comfyVueFactoryExport(vendor.source);
  const exports = installedExports(module.source);
  if (!factory || !exports) return incompatible(names.join('/'));
  const aliases = new Map<string, string>();
  const seen = new Set<string>();
  for (const match of module.source.matchAll(prime ? PRIME_DEFINITIONS : DEFINITIONS)) {
    const name = match[prime ? 2 : 3];
    if (!name || !names.includes(name)) continue;
    if (seen.has(name)) return incompatible(name);
    seen.add(name);
    const local = match[1],
      create = match[2];
    if (!local || !create || (!prime && !hasInstalledImport(module, vendor, factory, create)))
      return incompatible(name);
    const alias = exports.get(local);
    if (alias) aliases.set(name, alias);
  }
  return aliases;
}

/** Check the control contract using data fields, without creating a component instance. */
function hasControlShape(
  component: UnknownRecord,
  name: string,
  props: readonly string[],
  prime: boolean,
): boolean {
  if (prime) {
    const base = component.extends;
    return (
      typeof component.render === 'function' &&
      isRecord(base) &&
      base.name === 'Base' + name &&
      isRecord(base.props) &&
      Object.hasOwn(base.props, name === role.primeSelect ? 'options' : 'suggestions')
    );
  }
  const options = component.props;
  if (
    typeof component.setup !== 'function' ||
    !isRecord(options) ||
    !props.every((key) => Object.hasOwn(options, key))
  )
    return false;
  return (
    !props.includes('modelValue') ||
    (Array.isArray(component.emits) && component.emits.includes('update:modelValue'))
  );
}

/** Require one distinct object at the declared alias, with no same-name peer. */
function installedComponent(
  exports: UnknownRecord,
  name: string,
  alias: string,
  props: readonly string[],
  prime: boolean,
) {
  const fields = Object.getOwnPropertyDescriptors(exports);
  const unique = new Set<UnknownRecord>();
  const matches = prime ? matchesComfyPrimeComponent : matchesComfyVueComponent;
  for (const field of Object.values(fields)) {
    const value: unknown = field.value;
    if (isRecord(value) && matches(value, name)) unique.add(value);
  }
  const [component] = unique;
  if (
    unique.size !== 1 ||
    !component ||
    fields[alias]?.value !== component ||
    !hasControlShape(component, name, props, prime)
  )
    return incompatible(name);
  return component;
}

/** Keep only one declaration match alive while walking a large chunk. */
function declaresRole(module: ComfyFrontendModule, name: string, prime: boolean): boolean {
  for (const match of module.source.matchAll(prime ? PRIME_DEFINITIONS : DEFINITIONS))
    if (match[prime ? 2 : 3] === name) return true;
  return false;
}

/**
 * Find the chunk with the control Comfy's Settings draw. A Comfy that ships PrimeVue's draws that
 * one, though its own may sit in a chunk nearer to the entry; a later Comfy keeps a PrimeVue
 * bundle without it.
 */
async function settingsOwner(
  document: Document,
  fetchText: RuntimeTextFetcher,
  roleName: string,
  primeName: string,
) {
  const { modules } = await discoverModules(document, fetchText, [
    {
      key: 'control',
      decidedBy: (url) => isComfyVendorModule(url, 'primeVue'),
      matches: (module) =>
        isComfyVendorModule(module.url, 'primeVue')
          ? declaresRole(module, primeName, true)
          : declaresRole(module, roleName, false),
    },
    { key: 'vue', matches: (module) => isComfyVendorModule(module.url, 'vue') },
  ]);
  const owner = requireModule(modules, 'control');
  return {
    owner,
    vue: requireModule(modules, 'vue'),
    prime: isComfyVendorModule(owner.url, 'primeVue'),
  };
}
/** Name the select family the installed Settings panel renders. */
export interface ComfySettingsSelectComponent {
  readonly form: 'primeVue' | 'singleSelect' | 'translatedSingleSelect';
  readonly component: UnknownRecord;
}

/** Load the select Comfy's Settings panel renders: PrimeVue's, or its own on later hosts. */
export async function loadComfySettingsSelectComponent(
  documentRef: Document,
  fetchText: RuntimeTextFetcher = comfyRuntimeDiscovery(documentRef).read,
  importModule: RuntimeModuleImporter = installedImporter(documentRef, fetchText),
): Promise<ComfySettingsSelectComponent> {
  const { owner, vue, prime } = await settingsOwner(
    documentRef,
    fetchText,
    role.singleSelect,
    role.primeSelect,
  );
  const aliases = advertisedComponents(
    owner,
    vue,
    prime ? [role.primeSelect] : [role.singleSelect, role.appSingleSelect],
    prime,
  );
  const name = prime
    ? role.primeSelect
    : aliases.has(role.appSingleSelect)
      ? role.appSingleSelect
      : role.singleSelect;
  const alias = aliases.get(name);
  if (!alias) return incompatible(name);
  const component = installedComponent(
    await importModule(owner.url),
    name,
    alias,
    ['modelValue', 'options'],
    prime,
  );
  return {
    component,
    form: prime
      ? 'primeVue'
      : name === role.appSingleSelect
        ? 'translatedSingleSelect'
        : 'singleSelect',
  };
}
/** Name the editable multi-value control the installed Comfy ships. */
export type ComfySettingsTagEntryComponents =
  | { readonly form: 'primeVue'; readonly autoComplete: UnknownRecord }
  | {
      /** Comfy 1.59 exports one editor that renders each value and its removal itself. */
      readonly form: 'tagEditor';
      readonly editor: UnknownRecord;
      readonly input: UnknownRecord;
    }
  | {
      readonly form: 'tagsInput';
      readonly root: UnknownRecord;
      readonly input: UnknownRecord;
      readonly item: UnknownRecord;
      readonly itemDelete: UnknownRecord;
      readonly itemText: UnknownRecord;
    };

/** Load Comfy's editable multi-value control: PrimeVue's AutoComplete, or its own on later hosts. */
export async function loadComfySettingsTagEntryComponents(
  documentRef: Document,
  fetchText: RuntimeTextFetcher = comfyRuntimeDiscovery(documentRef).read,
  importModule: RuntimeModuleImporter = installedImporter(documentRef, fetchText),
): Promise<ComfySettingsTagEntryComponents> {
  const { owner, vue, prime } = await settingsOwner(
    documentRef,
    fetchText,
    role.tagsInput,
    role.primeAutoComplete,
  );
  const aliases = advertisedComponents(
    owner,
    vue,
    prime
      ? [role.primeAutoComplete]
      : [
          role.tagsInput,
          role.tagsInputInput,
          role.tagEditor,
          role.tagsInputItem,
          role.tagsInputItemDelete,
          role.tagsInputItemText,
        ],
    prime,
  );
  const editor = aliases.has(role.tagEditor);
  const required = prime
    ? [role.primeAutoComplete]
    : editor
      ? [role.tagEditor, role.tagsInputInput]
      : [
          role.tagsInput,
          role.tagsInputInput,
          role.tagsInputItem,
          role.tagsInputItemDelete,
          role.tagsInputItemText,
        ];
  for (const name of required) if (!aliases.has(name)) return incompatible(name);
  const exports = await importModule(owner.url);
  const part = (name: string, ...keys: string[]) =>
    installedComponent(exports, name, aliases.get(name) ?? incompatible(name), keys, prime);
  if (prime) return { form: 'primeVue', autoComplete: part(role.primeAutoComplete) };
  const input = part(role.tagsInputInput, 'placeholder', 'asChild');
  if (editor)
    return { form: 'tagEditor', editor: part(role.tagEditor, 'modelValue', 'delimiter'), input };
  return {
    form: 'tagsInput',
    root: part(role.tagsInput, 'modelValue', 'delimiter'),
    input,
    item: part(role.tagsInputItem, 'value', 'disabled'),
    itemText: part(role.tagsInputItemText, 'as', 'asChild'),
    itemDelete: part(role.tagsInputItemDelete, 'as', 'asChild'),
  };
}
