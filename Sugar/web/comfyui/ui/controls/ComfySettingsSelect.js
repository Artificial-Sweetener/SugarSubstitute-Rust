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
import { vueMountById } from '../core/ComfyVueMount.js';
import { isRecord } from '../types/common.js';
import { COMFY_SETTINGS_OVERLAY_BASE_Z_INDEX } from '../core/OverlayStacking.js';
import { loadComfySettingsSelectComponent, loadComfySettingsTagEntryComponents, loadComfyVueRenderRuntime, } from '../surface/ComfyRuntimeModuleLoader.js';
import { findComfyNodeCardProvisions, findComfyVueAppContext } from '../surface/ComfyVueTree.js';
import { NativeRendererAcquisition } from '../surface/NativeRendererAcquisition.js';
/**
 * Build one editable multi-value control from whichever family the installed Comfy ships.
 *
 * Comfy's own tag input has no suggestion popup, so its text field offers the application's
 * suggestions through a browser datalist that `listId` names.
 */
export function createComfySettingsTagEntryVNode(vue, tagEntry, props, listId) {
    const disabled = props.disabled ?? false;
    const change = (values) => {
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
            onComplete: (event) => {
                props.onComplete(readAutocompleteQuery(event));
            },
            placeholder: props.placeholder ?? '',
            suggestions: props.suggestions,
        });
    const suggest = (event) => {
        const field = isRecord(event) ? event.target : null;
        props.onComplete(field instanceof HTMLInputElement ? field.value : '');
    };
    const model = {
        alwaysEditing: true,
        disabled,
        modelValue: props.values,
        'onUpdate:modelValue': (values) => {
            change(values);
            props.onComplete('');
        },
    };
    const field = (scope) => vue.h(tagEntry.input, {
        'aria-label': props.ariaLabel,
        isEmpty: isRecord(scope) && scope.isEmpty === true,
        list: listId,
        onFocus: suggest,
        onInput: suggest,
        placeholder: props.placeholder ?? '',
    });
    const tags = tagEntry.form === 'tagEditor'
        ? vue.h(tagEntry.editor, model, { input: (scope) => [field(scope)] })
        : vue.h(tagEntry.root, model, {
            default: (scope) => [
                ...props.values.map((value) => vue.h(tagEntry.item, { key: value, value }, {
                    default: () => [
                        vue.h(tagEntry.itemText, {}),
                        vue.h(tagEntry.itemDelete, { 'aria-label': 'Remove ' + value }),
                    ],
                })),
                field(scope),
            ],
        });
    const suggestions = vue.h('datalist', { id: listId }, props.suggestions.map((value) => vue.h('option', { key: value, value })));
    return vue.h('div', { class: 'sugarcubes-comfy-settings-autocomplete' }, [tags, suggestions]);
}
/**
 * Root a control in one component for the life of its mount, so components nested under plain
 * elements inherit the application context Comfy's own controls read their translations and
 * providers from, and each new description updates the mounted control instead of replacing it.
 */
function comfySettingsControlRoot(describe) {
    let current;
    let revision = 0;
    const root = Object.assign(() => describe(current), { props: ['revision'] });
    return (vue, props) => {
        current = props;
        return vue.h(root, { revision: ++revision });
    };
}
/** Describe one select to whichever component family the installed Settings panel renders. */
export function createComfySettingsSelectProps(select, props) {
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
        'onUpdate:modelValue': (value) => {
            if (typeof value === 'string')
                props.onChange(value);
        },
        options: props.options.map(({ label, value }) => ({ name: label, value })),
    };
}
/** Build the shared PrimeVue overlay policy for installed Settings controls. */
export function createComfySettingsOverlayProps() {
    return {
        appendTo: 'body',
        autoZIndex: true,
        baseZIndex: COMFY_SETTINGS_OVERLAY_BASE_Z_INDEX,
        overlayClass: 'sugarcubes-comfy-settings-overlay',
    };
}
/** Own native Settings component discovery and every resulting Vue mount. */
export class InstalledComfySettingsSelectRenderer {
    #document;
    #mountRuntime = null;
    #acquisition;
    #select = null;
    #tagEntry = null;
    #tagEntryLists = 0;
    /** Bind installed component discovery to the active Comfy document. */
    constructor(documentRef) {
        this.#document = documentRef;
        this.#acquisition = new NativeRendererAcquisition(documentRef);
    }
    /** Mount Comfy's Settings SingleSelect with its body-level popover. */
    mountSingle(target, props) {
        return this.#mount(target, props, () => this.#loadSelect(), ({ appContext, select, vue }, currentProps) => ({
            appContext,
            vnode: vue.h(select.component, createComfySettingsSelectProps(select, currentProps)),
            vue,
        }));
    }
    /** Mount Comfy's editable multi-value control with the application's suggestions. */
    mountAutocomplete(target, props) {
        const listId = 'sugarcubes-comfy-settings-suggestions-' + String(++this.#tagEntryLists);
        let root;
        return this.#mount(target, props, () => this.#loadTagEntry(), (runtime, currentProps) => {
            root ??= comfySettingsControlRoot((props) => createComfySettingsTagEntryVNode(runtime.vue, runtime.tagEntry, props, listId));
            return {
                appContext: runtime.appContext,
                vnode: root(runtime.vue, currentProps),
                vue: runtime.vue,
            };
        });
    }
    /** Mount one installed control and provide a race-safe unmount handle. */
    #mount(target, initialProps, loadRuntime, createVNode) {
        let disposed = false;
        let props = initialProps;
        let revision = 0;
        const root = vueMountById(this.#document);
        if (!root || !findComfyVueAppContext(root)) {
            target.dataset.comfySettingsControlState = 'unavailable';
            return { update: () => undefined, unmount: () => undefined };
        }
        const render = () => {
            const requestedRevision = ++revision;
            void loadRuntime()
                .then((runtime) => {
                if (disposed || requestedRevision !== revision)
                    return;
                const { appContext, vnode, vue } = createVNode(runtime, props);
                if (!isRecord(vnode)) {
                    throw new TypeError('Comfy Settings select returned an invalid VNode.');
                }
                vnode.appContext = appContext;
                vue.render(vnode, target);
            })
                .catch((error) => {
                if (disposed || requestedRevision !== revision)
                    return;
                target.dataset.comfySettingsControlState = 'unavailable';
                console.error('[SugarCubes] Unable to mount Comfy Settings select.', error);
            });
        };
        render();
        return {
            update: (nextProps) => {
                if (disposed)
                    return;
                props = nextProps;
                render();
            },
            unmount: () => {
                if (disposed)
                    return;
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
    async #loadMountRuntime() {
        this.#mountRuntime ??= this.#acquisition
            .acquire(() => loadComfyVueRenderRuntime(this.#document))
            .then((vue) => {
            if (!vue)
                throw new Error('Comfy Vue runtime is unavailable without a window.');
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
    async #loadSelect() {
        this.#select ??= Promise.all([
            this.#loadMountRuntime(),
            loadComfySettingsSelectComponent(this.#document),
        ]).then(([runtime, select]) => ({ ...runtime, select }));
        return await this.#select;
    }
    /** Resolve the installed multi-value control once, independently of the select. */
    async #loadTagEntry() {
        this.#tagEntry ??= Promise.all([
            this.#loadMountRuntime(),
            loadComfySettingsTagEntryComponents(this.#document),
        ]).then(([runtime, tagEntry]) => ({ ...runtime, tagEntry }));
        return await this.#tagEntry;
    }
}
/** Narrow AutoComplete's host value before it reaches application state. */
function readAutocompleteValues(value) {
    if (!Array.isArray(value))
        return [];
    return value.filter((entry) => typeof entry === 'string');
}
/** Narrow PrimeVue's completion event before filtering application suggestions. */
function readAutocompleteQuery(event) {
    return isRecord(event) && typeof event.query === 'string' ? event.query : '';
}
/** Own the state and lifecycle of one Comfy Settings SingleSelect. */
export class ComfySettingsSingleSelectControl {
    element;
    #renderer;
    #ariaLabel;
    #onChange;
    #disabled;
    #mount = null;
    #options;
    #value;
    /** Create one single-value Settings select. */
    constructor(documentRef, renderer, props) {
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
    value() {
        return this.#value;
    }
    /** Replace selectable options and the selected value in one native remount. */
    update({ disabled = this.#disabled, options = this.#options, value = this.#value, }) {
        this.#disabled = disabled;
        this.#options = [...options];
        this.#value = value;
        this.#render();
    }
    /** Release Comfy's Vue subtree. */
    dispose() {
        this.#mount?.unmount();
        this.#mount = null;
    }
    /** Reconcile the native component with application-owned state. */
    #render() {
        const props = {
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
    element;
    #renderer;
    #ariaLabel;
    #onChange;
    #placeholder;
    #mount = null;
    #options;
    #suggestions = [];
    #values;
    /** Create one editable multi-value Settings autocomplete. */
    constructor(documentRef, renderer, props) {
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
    values() {
        return [...this.#values];
    }
    /** Replace available and selected values in one native remount. */
    update({ options = this.#options, values = this.#values, }) {
        this.#options = [...options];
        this.#values = [...values];
        this.#render();
    }
    /** Release Comfy's Vue subtree. */
    dispose() {
        this.#mount?.unmount();
        this.#mount = null;
    }
    /** Reconcile the native component with application-owned state. */
    #render() {
        const props = {
            ariaLabel: this.#ariaLabel,
            ...(this.#placeholder ? { placeholder: this.#placeholder } : {}),
            suggestions: this.#suggestions,
            values: this.#values,
            onComplete: (query) => {
                const trimmedQuery = query.trim();
                const normalizedQuery = trimmedQuery.toLocaleLowerCase();
                const selected = new Set(this.#values.map((value) => value.toLocaleLowerCase()));
                const matchingOptions = this.#options.filter((option) => !selected.has(option.toLocaleLowerCase()) &&
                    (!normalizedQuery || option.toLocaleLowerCase().includes(normalizedQuery)));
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
function uniqueNonEmptyValues(values) {
    const seen = new Set();
    const normalized = [];
    for (const value of values) {
        const trimmed = value.trim();
        const key = trimmed.toLocaleLowerCase();
        if (!trimmed || seen.has(key))
            continue;
        seen.add(key);
        normalized.push(trimmed);
    }
    return normalized;
}
