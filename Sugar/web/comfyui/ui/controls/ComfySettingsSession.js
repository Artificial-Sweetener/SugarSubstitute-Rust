import { mountedVueApplication, vueMountById } from '../core/ComfyVueMount.js';
import { comfyRuntimeReadiness } from '../core/ComfyRuntimeReadiness.js';
import { isRecord } from '../types/common.js';
import { loadComfySettingsSelectComponent, loadComfySettingsTagEntryComponents, } from '../surface/ComfySettingsComponents.js';
import { loadComfyVueRenderRuntime } from '../surface/ComfyRuntimeModuleLoader.js';
import { findComfyNodeCardProvisions, findComfyVueAppContext } from '../surface/ComfyVueTree.js';
import { comfyRuntimeDiscovery } from '../surface/ComfyRuntimeDiscovery.js';
/** Share only operations from one loaded application and its installed module entry. */
class SettingsSession {
    documentRef;
    root;
    app;
    ready;
    entry;
    url;
    #mount;
    #select;
    #tags;
    /** Require a mounted owner before any request is made. */
    constructor(documentRef, root) {
        this.documentRef = documentRef;
        this.root = root;
        this.app = mountedVueApplication(root);
        this.ready = comfyRuntimeReadiness(documentRef);
        this.url = comfyRuntimeDiscovery(documentRef).entry;
        const entry = Array.from(documentRef.scripts).find((script) => script.type === 'module' && script.src === this.url);
        if (!entry)
            throw new Error('The installed Settings entry is unavailable.');
        this.entry = entry;
    }
    /** Check handles only. A warm update must never walk the page or module graph. */
    current() {
        return (!this.ready.aborted &&
            this.entry.isConnected &&
            this.entry.src === this.url &&
            this.entry.type === 'module' &&
            vueMountById(this.documentRef) === this.root &&
            mountedVueApplication(this.root) === this.app);
    }
    /** Keep failures local to one operation until the installed generation changes. */
    select() {
        return (this.#select ??= Promise.all([
            this.#runtime(),
            loadComfySettingsSelectComponent(this.documentRef),
        ]).then(([runtime, select]) => ({ ...runtime, select })));
    }
    /** Share the tag family independently from the single select. */
    tags() {
        return (this.#tags ??= Promise.all([
            this.#runtime(),
            loadComfySettingsTagEntryComponents(this.documentRef),
        ]).then(([runtime, tagEntry]) => ({ ...runtime, tagEntry })));
    }
    /** Use the current tooltip provider only after the installed Vue has been verified. */
    #runtime() {
        return (this.#mount ??= loadComfyVueRenderRuntime(this.documentRef).then((vue) => {
            const context = this.current() ? findComfyVueAppContext(this.root) : null;
            if (!context)
                throw new Error('Comfy Vue application context was not found.');
            const provides = findComfyNodeCardProvisions(this.root);
            return { vue, appContext: provides ? { ...context, provides } : context };
        }));
    }
}
const sessions = new WeakMap();
const mounts = new WeakMap();
/** Mount one installed control and provide a race-safe unmount handle. */
export function mountInstalledSettings(documentRef, target, initialProps, loadRuntime, createVNode) {
    mounts.get(target)?.();
    let props = initialProps;
    let revision = 0;
    let failed = false;
    let session;
    let ready;
    let renderer;
    const owns = () => mounts.get(target) === unmount;
    const release = () => {
        revision++;
        failed = false;
        ready?.removeEventListener('abort', replace);
        ready = undefined;
        session = undefined;
        const previous = renderer;
        renderer = undefined;
        previous?.render(null, target);
    };
    const unmount = () => {
        if (!owns())
            return;
        mounts.delete(target);
        release();
    };
    const replace = () => {
        release();
        queueMicrotask(() => {
            if (!owns())
                return;
            if (target.isConnected)
                render();
            else
                unmount();
        });
    };
    const render = () => {
        if (!owns())
            return;
        if (session && !session.current())
            release();
        if (failed)
            return;
        if (!ready) {
            ready = comfyRuntimeReadiness(documentRef);
            ready.addEventListener('abort', replace, { once: true });
        }
        const requested = ++revision;
        const commit = async () => {
            if (target.ownerDocument !== documentRef || documentRef !== globalThis.document)
                throw new Error('Wrong Settings document.');
            if (!session) {
                const root = vueMountById(documentRef);
                if (!root || !findComfyVueAppContext(root)) {
                    target.dataset.comfySettingsControlState = 'unavailable';
                    return;
                }
                const known = sessions.get(comfyRuntimeReadiness(documentRef));
                session = known?.current() ? known : new SettingsSession(documentRef, root);
                sessions.set(session.ready, session);
            }
            const source = session;
            const runtime = await loadRuntime(source);
            if (!owns() || requested !== revision)
                return;
            if (!target.isConnected || target.ownerDocument !== documentRef)
                return unmount();
            if (!source.current())
                return replace();
            const current = () => !failed &&
                owns() &&
                session === source &&
                source.current() &&
                target.isConnected &&
                target.ownerDocument === documentRef;
            const vnode = createVNode(runtime, props, current);
            if (!isRecord(vnode))
                throw new TypeError('Comfy Settings select returned an invalid VNode.');
            vnode.appContext = runtime.appContext;
            delete target.dataset.comfySettingsControlState;
            renderer = runtime.vue;
            runtime.vue.render(vnode, target);
        };
        void commit().catch((error) => {
            if (!owns() || requested !== revision)
                return;
            if (session && !session.current())
                return replace();
            if (!target.isConnected)
                return unmount();
            failed = true;
            const previous = renderer;
            renderer = undefined;
            previous?.render(null, target);
            target.dataset.comfySettingsControlState = 'unavailable';
            console.error('[SugarCubes] Unable to mount Comfy Settings select.', error);
        });
    };
    mounts.set(target, unmount);
    render();
    return {
        update: (nextProps) => {
            props = nextProps;
            render();
        },
        unmount,
    };
}
