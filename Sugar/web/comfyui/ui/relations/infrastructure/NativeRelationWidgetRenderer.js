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
/** Mount shared values and link selectors through Comfy's exact widget component family. */
import { comfyChoiceOptions } from '../../surface/ComfyChoiceOptions.js';
import { COMFY_VALUE_CONTROL } from '../../core/ComfyNodeCardLandmarks.js';
import { comfyVueComponent } from '../../core/ComfyVueComponents.js';
import { vueMountById } from '../../core/ComfyVueMount.js';
import { mountedComfyStore } from '../../core/ComfyPiniaStores.js';
import { ComfyStoredWidgetMount, takesStoredWidget } from '../../surface/ComfyStoredWidgetMount.js';
import { isRecord } from '../../types/common.js';
import { NativeLinkLabelLayout } from './NativeLinkLabelLayout.js';
import { NativeSeedWidgetMode } from './NativeSeedWidgetMode.js';
import { NativeLinkChoiceLabels } from './NativeLinkChoiceLabels.js';
import { scopeNativeVueMountContext } from '../../surface/NativeVueMountContext.js';
import { findComfyNodeCardProvisions, findComfyVueAppContext } from '../../surface/ComfyVueTree.js';
import { loadComfyNativeWidgetRuntime } from '../../surface/ComfyNativeWidgetRuntime.js';
import { comfyRuntimeReadiness } from '../../core/ComfyRuntimeReadiness.js';
import { ComfyRuntimeAssetUnavailableError } from '../../surface/ComfyRuntimeAssetRequest.js';
import { registerNativeWidgetMount, releaseNativeWidgetMount, } from '../../surface/NativeWidgetMountBoundary.js';
import { NativeChoiceRestrictions } from '../../surface/NativeChoiceRestrictions.js';
import { prepareNativePresentation } from '../../surface/NativePresentationReady.js';
import { containMenuGesture } from '../../menus/MenuDispatcher.js';
import { choiceRestrictions } from '../domain/FieldCompatibility.js';
const owners = new WeakMap();
/** Delegate component rendering and menu interaction to Comfy while relations own only value policy. */
export class NativeRelationWidgetRenderer {
    document;
    reportError;
    reuse;
    appearance;
    exact;
    #labelLayout;
    /** Bind the host; resolve its native capabilities when the first surface mounts. */
    constructor(document, reportError, reuse, appearance, exact) {
        this.document = document;
        this.reportError = reportError;
        this.reuse = reuse;
        this.appearance = appearance;
        this.exact = exact;
        this.#labelLayout = new NativeLinkLabelLayout(document, reportError);
    }
    /** Mount one native field backed by an automatically discovered shared value. */
    mount(root, initial, change, changeMode) {
        let group = initial;
        let groupSignature = JSON.stringify(initial);
        const seed = initial.members[0]?.semantic === 'seed'
            ? {
                modes: ['fixed', 'randomize', 'increment', 'decrement'],
                readMode: () => group.seedMode,
                writeMode: changeMode,
                ...(this.reuse ? { reuse: this.reuse(initial.key) } : {}),
                ...(this.exact ? { exact: this.exact(initial.key) } : {}),
            }
            : null;
        const mount = this.#mount(root, () => {
            const domain = group.domain;
            const choices = choiceRestrictions(group.members);
            const options = domain.kind === 'number'
                ? {
                    min: domain.minimum,
                    max: domain.maximum,
                    step2: domain.step,
                    ...(domain.integer ? { precision: 0 } : {}),
                }
                : domain.kind === 'choice'
                    ? { values: choices.map((choice) => choice.value) }
                    : {};
            const widget = {
                name: `Global ${group.label}`,
                label: group.label,
                value: group.value,
                type: domain.kind === 'number'
                    ? 'number'
                    : domain.kind === 'choice'
                        ? 'combo'
                        : domain.kind === 'boolean'
                            ? 'toggle'
                            : 'text',
                options,
                ...(seed
                    ? {
                        controlWidget: {
                            value: group.seedMode,
                            update: (mode) => {
                                if (mode === 'fixed' ||
                                    mode === 'randomize' ||
                                    mode === 'increment' ||
                                    mode === 'decrement')
                                    changeMode(mode);
                            },
                        },
                    }
                    : {}),
            };
            return {
                component: domain.kind === 'number'
                    ? comfyVueComponent.widgetNumber
                    : domain.kind === 'choice'
                        ? comfyVueComponent.widgetSelect
                        : domain.kind === 'boolean'
                            ? comfyVueComponent.widgetToggleSwitch
                            : comfyVueComponent.widgetText,
                widget,
                value: group.value,
                seed,
                choices,
            };
        }, change);
        return {
            update: (next) => {
                const signature = JSON.stringify(next);
                group = next;
                if (signature === groupSignature)
                    return;
                groupSignature = signature;
                mount.refresh();
            },
            dispose: mount.dispose,
        };
    }
    /** Render link and literal choices inside the same native select used by ordinary fields. */
    mountChoice(root, label, change, nativeInputName) {
        let value = '';
        let choices = [];
        let disabled = false;
        let signature = '';
        root.dataset.scChoiceInline = '';
        const labels = new NativeLinkChoiceLabels(root, this.#labelLayout);
        const mount = this.#mount(root, () => ({
            component: comfyVueComponent.widgetSelect,
            value,
            seed: null,
            widget: {
                name: nativeInputName ?? label,
                label,
                type: 'combo',
                value,
                options: {
                    disabled,
                    ...comfyChoiceOptions(() => choices),
                },
            },
            choices: choices.map((choice) => ({ value: choice.label, blockers: choice.blockers })),
        }), (value) => {
            if (typeof value === 'string')
                change(value);
        });
        return {
            update: (next, options, inactive = false, preferredLabels) => {
                const nextSignature = JSON.stringify([next, options, inactive, preferredLabels]);
                if (signature === nextSignature)
                    return;
                signature = nextSignature;
                value = next;
                choices = options;
                disabled = inactive;
                mount.refresh();
                labels.update(preferredLabels ?? options.map((choice) => choice.label));
            },
            dispose: () => {
                labels.dispose();
                delete root.dataset.scChoiceInline;
                mount.dispose();
            },
        };
    }
    /** Own native Vue mounting once for toolbar fields, linked fields, and titlebar selectors. */
    #mount(root, request, change) {
        owners.get(root)?.();
        root.classList.add('sugarcubes-native-widget');
        const retainInteraction = (event) => event.stopPropagation();
        const events = ['pointerdown', 'mousedown', 'click'];
        for (const name of events)
            root.addEventListener(name, retainInteraction);
        const releaseMenuGesture = containMenuGesture(root);
        let disposed = false;
        let epoch = 0;
        let ready;
        let active = () => false;
        let render = null;
        let unmount = null;
        // A Comfy whose fields read their widget from its value store gets this field's widget there.
        let stored = null;
        let presentationQueued = false;
        const seedMode = new NativeSeedWidgetMode();
        const appearance = this.appearance?.();
        const stopAppearance = appearance?.subscribeAppearance(() => {
            if (request().seed)
                refresh();
        });
        const constraints = new NativeChoiceRestrictions(root);
        const release = () => {
            epoch++;
            ready?.removeEventListener('abort', reconnect);
            ready = undefined;
            active = () => false;
            render = null;
            releaseNativeWidgetMount(root);
            const clear = unmount;
            unmount = null;
            try {
                clear?.();
            }
            finally {
                stored?.dispose();
                stored = null;
            }
        };
        const dispose = () => {
            if (disposed)
                return;
            disposed = true;
            owners.delete(root);
            stopAppearance?.();
            constraints.dispose();
            for (const name of events)
                root.removeEventListener(name, retainInteraction);
            releaseMenuGesture();
            root.classList.remove('sugarcubes-native-widget');
            release();
        };
        const reconnect = () => {
            release();
            queueMicrotask(() => {
                if (disposed || ready)
                    return;
                if (root.isConnected)
                    acquire();
                else
                    dispose();
            });
        };
        const refresh = () => {
            if (disposed)
                return;
            if (!active())
                return reconnect();
            render?.();
        };
        const acquire = () => {
            const current = ++epoch;
            const appRoot = vueMountById(this.document);
            const context = appRoot ? findComfyVueAppContext(appRoot) : null;
            const watch = comfyRuntimeReadiness(this.document);
            ready = watch;
            watch.addEventListener('abort', reconnect, { once: true });
            let store = mountedComfyStore(appRoot, 'widgetValue');
            let usesStore = false;
            const currentHost = () => !disposed &&
                current === epoch &&
                !watch.aborted &&
                root.ownerDocument === this.document &&
                vueMountById(this.document) === appRoot &&
                (appRoot ? findComfyVueAppContext(appRoot) : null) === context &&
                (!usesStore || mountedComfyStore(appRoot, 'widgetValue') === store);
            active = currentHost;
            if (!appRoot || !context || root.ownerDocument !== this.document)
                return;
            void loadComfyNativeWidgetRuntime(this.document)
                .then((runtime) => {
                if (disposed || current !== epoch)
                    return;
                if (!root.isConnected)
                    return dispose();
                if (!currentHost())
                    return reconnect();
                store = mountedComfyStore(appRoot, 'widgetValue');
                // Comfy's widgets take what its application root provides to every card, such as the
                // tooltip provider; the bare application context does not carry it.
                const provides = appRoot ? findComfyNodeCardProvisions(appRoot) : null;
                const scopedContext = scopeNativeVueMountContext(provides ? { ...context, provides } : context);
                render = () => {
                    if (!currentHost())
                        return;
                    const { component, widget, value, seed, choices } = request();
                    const previousKey = seedMode.key;
                    const focused = root.contains(this.document.activeElement)
                        ? this.document.activeElement
                        : null;
                    const key = seed
                        ? seedMode.prepare(widget, seed, root.querySelector('[data-sc-seed-split]') !== null ||
                            (appearance !== undefined && appearance.appearance.style !== 'comfy'))
                        : null;
                    const definition = runtime.components.get(component);
                    if (!definition)
                        throw new Error('Comfy widget definition is unavailable.');
                    usesStore = takesStoredWidget(definition);
                    if (usesStore) {
                        stored ??= ComfyStoredWidgetMount.of(store, this.reportError, () => currentHost() && root.isConnected);
                        if (!stored)
                            throw new Error('Comfy widget value store is unavailable.');
                    }
                    const vnode = runtime.h(definition, {
                        ...(key === null ? {} : { key }),
                        ...(stored && takesStoredWidget(definition) ? stored.props(widget) : { widget }),
                        modelValue: value,
                        'onUpdate:modelValue': (next) => {
                            if (currentHost() &&
                                root.isConnected &&
                                (typeof next === 'string' ||
                                    typeof next === 'number' ||
                                    typeof next === 'boolean'))
                                change(next);
                        },
                    });
                    if (!isRecord(vnode))
                        throw new TypeError('Comfy returned an invalid widget VNode.');
                    vnode.appContext = scopedContext;
                    runtime.render(vnode, root);
                    // WidgetWithControl initializes its local mode once; restore focus when history requires reinitialization.
                    if (seedMode.key !== previousKey && focused instanceof HTMLElement) {
                        if (focused instanceof HTMLInputElement) {
                            const input = root.querySelector('input[role="spinbutton"]');
                            input?.focus({ preventScroll: true });
                            if (input?.type === 'text' &&
                                focused.selectionStart !== null &&
                                focused.selectionEnd !== null)
                                input.setSelectionRange(focused.selectionStart, focused.selectionEnd);
                        }
                        else
                            root
                                .querySelector(COMFY_VALUE_CONTROL)
                                ?.focus({ preventScroll: true });
                    }
                    registerNativeWidgetMount(root, { vnode, seed });
                    constraints.update(choices);
                    if (!presentationQueued) {
                        presentationQueued = true;
                        queueMicrotask(() => {
                            presentationQueued = false;
                            if (currentHost() && root.isConnected)
                                prepareNativePresentation(root);
                        });
                    }
                };
                unmount = () => runtime.render(null, root);
                render();
            })
                .catch((error) => {
                if (disposed || current !== epoch)
                    return;
                if (!currentHost())
                    return reconnect();
                if (error instanceof ComfyRuntimeAssetUnavailableError)
                    return;
                const clear = unmount;
                unmount = null;
                render = null;
                releaseNativeWidgetMount(root);
                try {
                    clear?.();
                }
                finally {
                    stored?.dispose();
                    stored = null;
                }
                this.reportError(error);
            });
        };
        owners.set(root, dispose);
        acquire();
        return { refresh, dispose };
    }
}
