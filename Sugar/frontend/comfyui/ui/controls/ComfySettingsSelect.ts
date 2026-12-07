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
/** Mount Comfy's Settings selects in SugarCubes-owned metadata surfaces. */

import type { ComfyVueRenderRuntime } from '../surface/ComfyRuntimeFunctions.js';
import { vueMountById } from '../core/ComfyVueMount.js';
import { isRecord } from '../types/common.js';
import type { UnknownRecord } from '../types/common.js';
import { COMFY_SETTINGS_OVERLAY_BASE_Z_INDEX } from '../core/OverlayStacking.js';
import {
  loadComfySettingsSelectComponent,
  loadComfySettingsTagEntryComponents,
  loadComfyVueRenderRuntime,
  type ComfySettingsSelectComponent,
  type ComfySettingsTagEntryComponents,
} from '../surface/ComfyRuntimeModuleLoader.js';
import { findComfyNodeCardProvisions, findComfyVueAppContext } from '../surface/ComfyVueTree.js';
import { NativeRendererAcquisition } from '../surface/NativeRendererAcquisition.js';

export interface ComfySettingsSelectOption {
  label: string;
  value: string;
}

export interface ComfySettingsSingleSelectProps {
  ariaLabel: string;
  disabled?: boolean;
  options: readonly ComfySettingsSelectOption[];
  value: string;
  onChange(value: string): void;
}

export interface ComfySettingsAutocompleteProps {
  ariaLabel: string;
  disabled?: boolean;
  placeholder?: string;
  suggestions: readonly string[];
  values: readonly string[];
  onComplete(query: string): void;
  onChange(values: readonly string[]): void;
}

export interface ComfySettingsSelectMount<Props> {
  update(props: Props): void;
  unmount(): void;
}

export interface ComfySettingsSelectRenderer {
  mountSingle(
    target: HTMLElement,
    props: ComfySettingsSingleSelectProps,
  ): ComfySettingsSelectMount<ComfySettingsSingleSelectProps>;
  mountAutocomplete(
    target: HTMLElement,
    props: ComfySettingsAutocompleteProps,
  ): ComfySettingsSelectMount<ComfySettingsAutocompleteProps>;
}

interface ComfySettingsMountRuntime {
  appContext: UnknownRecord;
  vue: ComfyVueRenderRuntime;
}

interface ComfySettingsSelectRuntime extends ComfySettingsMountRuntime {
  select: ComfySettingsSelectComponent;
}

interface ComfySettingsTagEntryRuntime extends ComfySettingsMountRuntime {
  tagEntry: ComfySettingsTagEntryComponents;
}

/**
 * Build one editable multi-value control from whichever family the installed Comfy ships.
 *
 * Comfy's own tag input has no suggestion popup, so its text field offers the application's
 * suggestions through a browser datalist that `listId` names.
 */
export function createComfySettingsTagEntryVNode(
  vue: ComfyVueRenderRuntime,
  tagEntry: ComfySettingsTagEntryComponents,
  props: ComfySettingsAutocompleteProps,
  listId: string,
): unknown {
  const disabled = props.disabled ?? false;
  const change = (values: unknown): void => {
    props.onChange(readAutocompleteValues(values));
  };
  if (tagEntry.form === 'primeVue')
    return vue.h(tagEntry.autoComplete, {
      'aria-label': props.ariaLabel,
      ...createComfySettingsOverlayProps(),
      autoOptionFocus: true,
      class: 'sugarcubes-comfy-settings-autocomplete',
      delay: 0,
      disabled,
      forceSelection: false,
      modelValue: props.values,
      multiple: true,
      'onUpdate:modelValue': change,
      onComplete: (event: unknown) => {
        props.onComplete(readAutocompleteQuery(event));
      },
      placeholder: props.placeholder ?? '',
      suggestions: props.suggestions,
    });
  const suggest = (event: unknown): void => {
    const field = isRecord(event) ? event.target : null;
    props.onComplete(field instanceof HTMLInputElement ? field.value : '');
  };
  const model = {
    alwaysEditing: true,
    disabled,
    modelValue: props.values,
    'onUpdate:modelValue': (values: unknown) => {
      change(values);
      props.onComplete('');
    },
  };
  const field = (scope: unknown): unknown =>
    vue.h(tagEntry.input, {
      'aria-label': props.ariaLabel,
      isEmpty: isRecord(scope) && scope.isEmpty === true,
      list: listId,
      onFocus: suggest,
      onInput: suggest,
      placeholder: props.placeholder ?? '',
    });
  const tags =
    tagEntry.form === 'tagEditor'
      ? vue.h(tagEntry.editor, model, { input: (scope: unknown) => [field(scope)] })
      : vue.h(tagEntry.root, model, {
          default: (scope: unknown) => [
            ...props.values.map((value) =>
              vue.h(
                tagEntry.item,
                { key: value, value },
                {
                  default: () => [
                    vue.h(tagEntry.itemText, {}),
                    vue.h(tagEntry.itemDelete, { 'aria-label': 'Remove ' + value }),
                  ],
                },
              ),
            ),
            field(scope),
          ],
        });
  const suggestions = vue.h(
    'datalist',
    { id: listId },
    props.suggestions.map((value) => vue.h('option', { key: value, value })),
  );
  return vue.h('div', { class: 'sugarcubes-comfy-settings-autocomplete' }, [tags, suggestions]);
}

/**
 * Root a control in one component for the life of its mount, so components nested under plain
 * elements inherit the application context Comfy's own controls read their translations and
 * providers from, and each new description updates the mounted control instead of replacing it.
 */
function comfySettingsControlRoot<Props>(
  describe: (props: Props) => unknown,
): (vue: ComfyVueRenderRuntime, props: Props) => unknown {
  let current: Props | undefined;
  let revision = 0;
  const root = Object.assign(() => describe(current as Props), { props: ['revision'] });
  return (vue, props) => {
    current = props;
    return vue.h(root, { revision: ++revision });
  };
}

/** Describe one select to whichever component family the installed Settings panel renders. */
export function createComfySettingsSelectProps(
  select: ComfySettingsSelectComponent,
  props: ComfySettingsSingleSelectProps,
): UnknownRecord {
  const shared = {
    'aria-label': props.ariaLabel,
    class: 'sugarcubes-comfy-settings-select',
    disabled: props.disabled ?? false,
    modelValue: props.value,
  };
  if (select.form === 'primeVue')
    return {
      ...shared,
      ...createComfySettingsOverlayProps(),
      'onUpdate:modelValue': props.onChange,
      optionLabel: 'label',
      optionValue: 'value',
      options: props.options,
    };
  return {
    ...shared,
    // Comfy 1.59 names the trigger through a prop; earlier selects take the attribute alone.
    ...(select.form === 'translatedSingleSelect' ? { accessibleLabel: props.ariaLabel } : {}),
    contentStyle: { zIndex: COMFY_SETTINGS_OVERLAY_BASE_Z_INDEX },
    'onUpdate:modelValue': (value: unknown) => {
      if (typeof value === 'string') props.onChange(value);
    },
    options: props.options.map(({ label, value }) => ({ name: label, value })),
  };
}

/** Build the shared PrimeVue overlay policy for installed Settings controls. */
export function createComfySettingsOverlayProps(): {
  appendTo: 'body';
  autoZIndex: true;
  baseZIndex: number;
  overlayClass: string;
} {
  return {
    appendTo: 'body',
    autoZIndex: true,
    baseZIndex: COMFY_SETTINGS_OVERLAY_BASE_Z_INDEX,
    overlayClass: 'sugarcubes-comfy-settings-overlay',
  };
}

/** Own native Settings component discovery and every resulting Vue mount. */
export class InstalledComfySettingsSelectRenderer implements ComfySettingsSelectRenderer {
  readonly #document: Document;
  #mountRuntime: Promise<ComfySettingsMountRuntime> | null = null;
  readonly #acquisition: NativeRendererAcquisition;
  #select: Promise<ComfySettingsSelectRuntime> | null = null;
  #tagEntry: Promise<ComfySettingsTagEntryRuntime> | null = null;
  #tagEntryLists = 0;

  /** Bind installed component discovery to the active Comfy document. */
  constructor(documentRef: Document) {
    this.#document = documentRef;
    this.#acquisition = new NativeRendererAcquisition(documentRef);
  }

  /** Mount Comfy's Settings SingleSelect with its body-level popover. */
  mountSingle(
    target: HTMLElement,
    props: ComfySettingsSingleSelectProps,
  ): ComfySettingsSelectMount<ComfySettingsSingleSelectProps> {
    return this.#mount(
      target,
      props,
      () => this.#loadSelect(),
      ({ appContext, select, vue }, currentProps) => ({
        appContext,
        vnode: vue.h(select.component, createComfySettingsSelectProps(select, currentProps)),
        vue,
      }),
    );
  }

  /** Mount Comfy's editable multi-value control with the application's suggestions. */
  mountAutocomplete(
    target: HTMLElement,
    props: ComfySettingsAutocompleteProps,
  ): ComfySettingsSelectMount<ComfySettingsAutocompleteProps> {
    const listId = 'sugarcubes-comfy-settings-suggestions-' + String(++this.#tagEntryLists);
    let root:
      | ((vue: ComfyVueRenderRuntime, props: ComfySettingsAutocompleteProps) => unknown)
      | undefined;
    return this.#mount(
      target,
      props,
      () => this.#loadTagEntry(),
      (runtime, currentProps) => {
        root ??= comfySettingsControlRoot((props: ComfySettingsAutocompleteProps) =>
          createComfySettingsTagEntryVNode(runtime.vue, runtime.tagEntry, props, listId),
        );
        return {
          appContext: runtime.appContext,
          vnode: root(runtime.vue, currentProps),
          vue: runtime.vue,
        };
      },
    );
  }
  /** Mount one installed control and provide a race-safe unmount handle. */
  #mount<Props, Runtime extends ComfySettingsMountRuntime>(
    target: HTMLElement,
    initialProps: Props,
    loadRuntime: () => Promise<Runtime>,
    createVNode: (
      runtime: Runtime,
      props: Props,
    ) => {
      appContext: UnknownRecord;
      vnode: unknown;
      vue: ComfyVueRenderRuntime;
    },
  ): ComfySettingsSelectMount<Props> {
    let disposed = false;
    let props = initialProps;
    let revision = 0;
    const root = vueMountById(this.#document);
    if (!root || !findComfyVueAppContext(root)) {
      target.dataset.comfySettingsControlState = 'unavailable';
      return { update: () => undefined, unmount: () => undefined };
    }
    const render = (): void => {
      const requestedRevision = ++revision;
      void loadRuntime()
        .then((runtime) => {
          if (disposed || requestedRevision !== revision) return;
          const { appContext, vnode, vue } = createVNode(runtime, props);
          if (!isRecord(vnode)) {
            throw new TypeError('Comfy Settings select returned an invalid VNode.');
          }
          vnode.appContext = appContext;
          vue.render(vnode, target);
        })
        .catch((error: unknown) => {
          if (disposed || requestedRevision !== revision) return;
          target.dataset.comfySettingsControlState = 'unavailable';
          console.error('[SugarCubes] Unable to mount Comfy Settings select.', error);
        });
    };
    render();
    return {
      update: (nextProps) => {
        if (disposed) return;
        props = nextProps;
        render();
      },
      unmount: () => {
        if (disposed) return;
        disposed = true;
        revision += 1;
        void this.#mountRuntime
          ?.then(({ vue }) => {
            vue.render(null, target);
          })
          .catch(() => undefined);
      },
    };
  }

  /** Resolve the Vue renderer and Comfy's app context once for every Settings control. */
  async #loadMountRuntime(): Promise<ComfySettingsMountRuntime> {
    this.#mountRuntime ??= this.#acquisition
      .acquire(() => loadComfyVueRenderRuntime(this.#document))
      .then((vue) => {
        if (!vue) throw new Error('Comfy Vue runtime is unavailable without a window.');
        const root = vueMountById(this.#document);
        const appContext = root ? findComfyVueAppContext(root) : null;
        if (!appContext) {
          throw new Error('Comfy Vue application context was not found.');
        }
        // Comfy's controls take what its application root provides, such as the tooltip provider.
        const provides = root ? findComfyNodeCardProvisions(root) : null;
        return { appContext: provides ? { ...appContext, provides } : appContext, vue };
      });
    return await this.#mountRuntime;
  }

  /** Resolve the installed select once; an unavailable multi-value control does not withhold it. */
  async #loadSelect(): Promise<ComfySettingsSelectRuntime> {
    this.#select ??= Promise.all([
      this.#loadMountRuntime(),
      loadComfySettingsSelectComponent(this.#document),
    ]).then(([runtime, select]) => ({ ...runtime, select }));
    return await this.#select;
  }

  /** Resolve the installed multi-value control once, independently of the select. */
  async #loadTagEntry(): Promise<ComfySettingsTagEntryRuntime> {
    this.#tagEntry ??= Promise.all([
      this.#loadMountRuntime(),
      loadComfySettingsTagEntryComponents(this.#document),
    ]).then(([runtime, tagEntry]) => ({ ...runtime, tagEntry }));
    return await this.#tagEntry;
  }
}

/** Narrow AutoComplete's host value before it reaches application state. */
function readAutocompleteValues(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === 'string');
}

/** Narrow PrimeVue's completion event before filtering application suggestions. */
function readAutocompleteQuery(event: unknown): string {
  return isRecord(event) && typeof event.query === 'string' ? event.query : '';
}

/** Own the state and lifecycle of one Comfy Settings SingleSelect. */
export class ComfySettingsSingleSelectControl {
  readonly element: HTMLDivElement;
  readonly #renderer: ComfySettingsSelectRenderer;
  readonly #ariaLabel: string;
  readonly #onChange: (value: string) => void;
  #disabled: boolean;
  #mount: ComfySettingsSelectMount<ComfySettingsSingleSelectProps> | null = null;
  #options: ComfySettingsSelectOption[];
  #value: string;

  /** Create one single-value Settings select. */
  constructor(
    documentRef: Document,
    renderer: ComfySettingsSelectRenderer,
    props: ComfySettingsSingleSelectProps,
  ) {
    this.element = documentRef.createElement('div');
    this.element.className = 'sugarcubes-comfy-settings-select-host';
    this.#renderer = renderer;
    this.#ariaLabel = props.ariaLabel;
    this.#disabled = props.disabled ?? false;
    this.#onChange = props.onChange;
    this.#options = [...props.options];
    this.#value = props.value;
    this.#render();
  }

  /** Return the selected application value. */
  value(): string {
    return this.#value;
  }

  /** Replace selectable options and the selected value in one native remount. */
  update({
    disabled = this.#disabled,
    options = this.#options,
    value = this.#value,
  }: {
    disabled?: boolean;
    options?: readonly ComfySettingsSelectOption[];
    value?: string;
  }): void {
    this.#disabled = disabled;
    this.#options = [...options];
    this.#value = value;
    this.#render();
  }

  /** Release Comfy's Vue subtree. */
  dispose(): void {
    this.#mount?.unmount();
    this.#mount = null;
  }

  /** Reconcile the native component with application-owned state. */
  #render(): void {
    const props: ComfySettingsSingleSelectProps = {
      ariaLabel: this.#ariaLabel,
      disabled: this.#disabled,
      options: this.#options,
      value: this.#value,
      onChange: (value) => {
        this.#value = value;
        this.#render();
        this.#onChange(value);
      },
    };
    if (this.#mount) {
      this.#mount.update(props);
      return;
    }
    this.#mount = this.#renderer.mountSingle(this.element, props);
  }
}

/** Own one editable Comfy Settings AutoComplete and its suggestion policy. */
export class ComfySettingsAutocompleteControl {
  readonly element: HTMLDivElement;
  readonly #renderer: ComfySettingsSelectRenderer;
  readonly #ariaLabel: string;
  readonly #onChange: (values: readonly string[]) => void;
  readonly #placeholder: string | undefined;
  #mount: ComfySettingsSelectMount<ComfySettingsAutocompleteProps> | null = null;
  #options: string[];
  #suggestions: string[] = [];
  #values: string[];

  /** Create one editable multi-value Settings autocomplete. */
  constructor(
    documentRef: Document,
    renderer: ComfySettingsSelectRenderer,
    props: {
      ariaLabel: string;
      disabled?: boolean;
      options: readonly string[];
      placeholder?: string;
      values: readonly string[];
      onChange(values: readonly string[]): void;
    },
  ) {
    this.element = documentRef.createElement('div');
    this.element.className = 'sugarcubes-comfy-settings-autocomplete-host';
    this.#renderer = renderer;
    this.#ariaLabel = props.ariaLabel;
    this.#onChange = props.onChange;
    this.#options = [...props.options];
    this.#placeholder = props.placeholder;
    this.#values = [...props.values];
    this.#render();
  }

  /** Return every selected application value. */
  values(): string[] {
    return [...this.#values];
  }

  /** Replace available and selected values in one native remount. */
  update({
    options = this.#options,
    values = this.#values,
  }: {
    options?: readonly string[];
    values?: readonly string[];
  }): void {
    this.#options = [...options];
    this.#values = [...values];
    this.#render();
  }

  /** Release Comfy's Vue subtree. */
  dispose(): void {
    this.#mount?.unmount();
    this.#mount = null;
  }

  /** Reconcile the native component with application-owned state. */
  #render(): void {
    const props: ComfySettingsAutocompleteProps = {
      ariaLabel: this.#ariaLabel,
      ...(this.#placeholder ? { placeholder: this.#placeholder } : {}),
      suggestions: this.#suggestions,
      values: this.#values,
      onComplete: (query) => {
        const trimmedQuery = query.trim();
        const normalizedQuery = trimmedQuery.toLocaleLowerCase();
        const selected = new Set(this.#values.map((value) => value.toLocaleLowerCase()));
        const matchingOptions = this.#options.filter(
          (option) =>
            !selected.has(option.toLocaleLowerCase()) &&
            (!normalizedQuery || option.toLocaleLowerCase().includes(normalizedQuery)),
        );
        this.#suggestions =
          trimmedQuery &&
          !selected.has(normalizedQuery) &&
          !matchingOptions.some((option) => option.toLocaleLowerCase() === normalizedQuery)
            ? [trimmedQuery, ...matchingOptions]
            : matchingOptions;
        this.#render();
      },
      onChange: (values) => {
        this.#values = uniqueNonEmptyValues(values);
        this.#render();
        this.#onChange(this.#values);
      },
    };
    if (this.#mount) {
      this.#mount.update(props);
      return;
    }
    this.#mount = this.#renderer.mountAutocomplete(this.element, props);
  }
}

/** Normalize editable tags without preventing user-authored model names. */
function uniqueNonEmptyValues(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    const key = trimmed.toLocaleLowerCase();
    if (!trimmed || seen.has(key)) continue;
    seen.add(key);
    normalized.push(trimmed);
  }
  return normalized;
}
