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
/** Own Cube prompt editor sessions independently of renderer-specific native controls. */
import { isComfyWidgetDisabled } from '../graph/ComfyWidgetPresentation.js';
import { comfyNodeTitle } from '../graph/ComfyNodeTitle.js';
import { ModelSearch } from '../model_library/ModelSearch.js';
import { currentComfyWidgetValue, hasCurrentComfyWidgetText } from '../graph/ComfyWidgetValue.js';
import { comfyNodeGraph } from '../graph/ComfyNodeGraph.js';
import { preferredGraphNodes } from '../graph/GraphQuery.js';
import { PromptWidgetBinding } from './PromptWidgetBinding.js';
import { ComfyCanvasEditorKeyBoundary } from './ComfyCanvasEditorKeyBoundary.js';
import { preparePromptLoraCatalog, promptLoraMediaRevision, promptLoraModel, promptLoraName, } from './PromptLoraCatalog.js';
import { comfyPromptModelCompatibilityContext } from '../model_library/ComfyModelCompatibilityContext.js';
import { feedsPromptControl, promptControlEncoders, promptUpstreamLoras, } from './PromptControlSupport.js';
import { promptModelCompletions } from './PromptModelCompletions.js';
import { registerPromptEditorSurfaceOwner } from './PromptEditorSurface.js';
import { defaultPreferenceSource, } from './PromptEditorPreferences.js';
import { noTagLists } from './PromptTagListSource.js';
import { ComfyAdapter } from '../core/ComfyAdapter.js';
import { ToastService } from '../core/ToastService.js';
import { SURFACE_INPUT_HELD_ATTRIBUTE } from '../surface/motion/SurfaceInputHold.js';
import { setCubePromptWidgetHeight, clearCubePromptWidgetHeight, } from '../surface/CubePromptWidgetHeightStore.js';
/** Share native documents while renderer mounts and workflow ownership remain explicit. */
export class CubePromptEditorHost {
    appearance;
    #document;
    #search;
    #catalog;
    #report;
    #sessions = new Map();
    #retired = new WeakSet();
    #configuring = false;
    #restoreSurfaces = new Map();
    #release = null;
    #regions = null;
    #releaseRegions = null;
    #catalogSnapshot = null;
    #app;
    #loraCatalog = null;
    /** Open surfaces drawing catalog models, told whenever the catalog they read changes. */
    #catalogWatchers = new Set();
    #stopCatalog = null;
    #canvasKeys = null;
    #sceneQueue = null;
    #wildcards = null;
    #preferences = defaultPreferenceSource;
    #spellcheck = null;
    #tagLists = noTagLists;
    #booruPostLookup = null;
    #stopWildcards = null;
    #modelCompletions = null;
    #models = null;
    #toasts = null;
    /** Inject existing model catalog and feedback ownership. */
    constructor(document, catalog, report, appearance) {
        this.appearance = appearance;
        this.#document = document;
        this.#catalog = catalog;
        this.#report = report;
        this.#search = catalog.search ?? new ModelSearch(report);
    }
    /** Use the host notification surface only when an editor action needs feedback. */
    #notifications() {
        return (this.#toasts ??= new ToastService(new ComfyAdapter()));
    }
    /** Offer the native shortcut when browser permissions block the menu. */
    #clipboardRefused() {
        this.#notifications().push('warn', 'Clipboard unavailable', 'The clipboard could not be used from the menu. Ctrl+C, Ctrl+X and Ctrl+V still work.');
    }
    /** Enable prompt enhancement, regional links and the canvas key boundary before Cube fields render. */
    setup(regions = null, canvas = null) {
        this.#release ??= registerPromptEditorSurfaceOwner(this.#document, this);
        const scenes = canvas?.prompts?.scenes;
        this.#sceneQueue ??= scenes ? (scene) => scenes.queueScene(scene) : null;
        this.#app = canvas?.app ?? this.#app;
        const models = canvas?.models;
        this.#models ??= models ?? null;
        this.#modelCompletions ??= models
            ? promptModelCompletions(models, (backendValue) => this.#loraCatalog ? promptLoraModel(this.#loraCatalog, backendValue) : null, (changed) => {
                this.#catalogWatchers.add(changed);
                return () => this.#catalogWatchers.delete(changed);
            })
            : null;
        const preferences = canvas?.preferences;
        if (preferences)
            this.#preferences = preferences;
        this.#spellcheck ??= canvas?.spellcheck ?? null;
        if (canvas?.tagLists)
            this.#tagLists = canvas.tagLists;
        this.#booruPostLookup ??= canvas?.booruPostLookup ?? null;
        const wildcards = canvas?.prompts?.wildcards;
        if (wildcards && !this.#wildcards) {
            this.#wildcards = wildcards;
            this.#stopWildcards = wildcards.subscribe(() => {
                for (const session of this.#sessions.values())
                    session.editor?.setWildcardCatalog(wildcards.catalog);
            });
            // The folder is read again whenever the person returns to the page, so files added in a
            // file manager are decorated and completed without a reload.
            const refresh = () => {
                if (this.#document.visibilityState === 'visible')
                    void wildcards.refresh().catch(this.#report);
            };
            this.#document.addEventListener('visibilitychange', refresh);
            this.#document.defaultView?.addEventListener('focus', refresh);
            const stop = this.#stopWildcards;
            this.#stopWildcards = () => {
                stop();
                this.#document.removeEventListener('visibilitychange', refresh);
                this.#document.defaultView?.removeEventListener('focus', refresh);
            };
            refresh();
        }
        if (canvas && !this.#canvasKeys) {
            this.#canvasKeys = new ComfyCanvasEditorKeyBoundary(canvas.app, this.#document, (error) => canvas.logger.error('[SugarCubes] Prompt editor canvas key boundary unavailable.', {
                error,
            }));
            this.#canvasKeys.install();
        }
        if (regions && !this.#regions) {
            this.#regions = regions;
            const releaseHover = regions.connectPrompts(this);
            const releaseAccent = regions.accent.subscribe(() => {
                const accent = regions.accent.current();
                for (const session of this.#sessions.values())
                    session.editor?.setRegionAccent(accent);
            });
            this.#releaseRegions = () => {
                releaseHover();
                releaseAccent();
            };
        }
    }
    /** Acquire a field presentation without duplicating its native editor or serialized value. */
    mount(surface) {
        if (this.#retired.has(surface.widget)) {
            // Cards of a replaced workflow can re-render during their deferred teardown; keep them
            // native. A widget whose node is still in its graph once configuration ends was retained.
            if (this.#configuring || !belongsToGraph(surface.node))
                return null;
            this.#retired.delete(surface.widget);
        }
        const hidden = surface.textarea.hidden;
        const display = surface.textarea.style.getPropertyValue('display');
        const priority = surface.textarea.style.getPropertyPriority('display');
        const restore = () => {
            if (hasCurrentComfyWidgetText(surface.widget) &&
                surface.textarea.value !== currentComfyWidgetValue(surface.widget))
                surface.textarea.value = currentComfyWidgetValue(surface.widget);
            surface.textarea.hidden = hidden;
            if (display)
                surface.textarea.style.setProperty('display', display, priority);
            else
                surface.textarea.style.removeProperty('display');
        };
        this.#restoreSurfaces.set(surface, restore);
        let session = this.#sessions.get(surface.widget);
        if (!session) {
            const created = {
                node: surface.node,
                binding: new PromptWidgetBinding(this.#document, surface.node, surface.widget, (source) => {
                    created.editor?.refresh(source, this.#readOnly(created.active));
                }),
                surfaces: new Set(),
                editor: null,
                active: surface,
                disposed: false,
                creating: false,
                creation: Promise.resolve(),
                creationError: null,
            };
            session = created;
            this.#sessions.set(surface.widget, session);
        }
        session.surfaces.add(surface);
        if (!session.active || availablePromptSurface(surface))
            session.active = surface;
        if (!session.editor && !session.creating) {
            session.creating = true;
            session.creation = this.#create(session, surface)
                .catch((error) => {
                session.creationError = error;
                this.#report(error);
            })
                .finally(() => {
                session.creating = false;
            });
        }
        if (session.active)
            this.#present(session, session.active);
        return () => {
            if (session.disposed)
                return;
            session.surfaces.delete(surface);
            this.#restoreSurfaces.get(surface)?.();
            this.#restoreSurfaces.delete(surface);
            if (!session.surfaces.size && !belongsToGraph(surface.node)) {
                this.#retire(surface.widget, session);
                return;
            }
            if (session.active === surface) {
                const remaining = [...session.surfaces];
                session.active =
                    remaining.filter(availablePromptSurface).at(-1) ?? remaining.at(-1) ?? null;
                if (session.active)
                    this.#present(session, session.active);
                else
                    session.editor?.element.remove();
            }
        };
    }
    /** Refresh retained sessions and report workflow retirement to their renderer owner. */
    refresh(surface) {
        const session = this.#sessions.get(surface.widget);
        if (!session || !session.surfaces.has(surface))
            return false;
        session.editor?.refresh(session.binding.read(), this.#readOnly(session.active));
        if (session.active === surface)
            this.#present(session, surface);
        return true;
    }
    /**
     * Complete the active prompt components belonging to one identified presentation.
     *
     * A component the attached presentation does not render, such as the prompt of a card whose
     * fields follow a linked node, has no layout to publish, so the presentation does not wait on it.
     */
    async ready(root) {
        await Promise.all([...this.#sessions.values()]
            .filter((session) => [...session.surfaces].some((surface) => root.contains(surface.textarea)))
            .map(async (session) => {
            await session.creation;
            if (session.disposed)
                return;
            if (!session.editor)
                throw new Error('Prompt component construction failed.', {
                    cause: session.creationError,
                });
            if (root.isConnected && session.editor.element.getClientRects().length === 0)
                return;
            await session.editor.whenPresented();
            if (!session.disposed && root.isConnected && !root.contains(session.editor.element))
                throw new Error('The prompt component is outside its owning presentation.');
        }));
    }
    /** Show a region hovered in another view on the matching separator of these prompts' editors. */
    highlightRegions(prompts, ordinal) {
        for (const session of this.#sessions.values())
            if (prompts.has(session.node))
                session.editor?.highlightRegion(ordinal);
    }
    /** Retire native documents before replacing an entire workflow; the model catalog is app-wide. */
    beforeConfigureGraph() {
        this.#configuring = true;
        for (const [widget, session] of [...this.#sessions]) {
            this.#retired.add(widget);
            this.#retire(widget, session);
        }
    }
    /** End the configuration window; retained prompts can present their editor again. */
    afterConfigureGraph() {
        this.#configuring = false;
    }
    /** Release the document registration and every editor-owned resource. */
    dispose() {
        this.#release?.();
        this.#release = null;
        this.#canvasKeys?.dispose();
        this.#canvasKeys = null;
        this.#releaseRegions?.();
        this.#releaseRegions = null;
        this.#regions = null;
        if (!('search' in this.#catalog))
            this.#search.dispose();
        this.#stopCatalog?.();
        this.#stopCatalog = null;
        this.#stopWildcards?.();
        this.#stopWildcards = null;
        this.#wildcards = null;
        this.beforeConfigureGraph();
    }
    /** Release one session's editor, value observation, measured height and borrowed surfaces. */
    #retire(widget, session) {
        session.disposed = true;
        session.editor?.dispose();
        session.editor = null;
        session.active = null;
        session.binding.dispose();
        clearCubePromptWidgetHeight(widget);
        for (const surface of session.surfaces) {
            this.#restoreSurfaces.get(surface)?.();
            this.#restoreSurfaces.delete(surface);
        }
        session.surfaces.clear();
        if (this.#sessions.get(widget) === session)
            this.#sessions.delete(widget);
    }
    /**
     * Load the bundled engine once and adapt the current shared model snapshot outside input.
     *
     * The editor mounts with the page's tag catalog, which a worker prepares; the native textarea
     * takes typing meanwhile, and the editor continues it.
     */
    async #create(session, surface) {
        const { SugarPromptEditor, promptTagsPrepared } = await import('./runtime/SugarPromptRuntime.js');
        await promptTagsPrepared(this.#tagLists, this.#report);
        if (session.disposed || !session.active)
            return;
        const textarea = session.active.textarea;
        session.editor = new SugarPromptEditor(this.#document, {
            ...this.#services(),
            place: (element) => textarea.before(element),
            document: null,
            source: session.binding.read(),
            label: comfyNodeTitle(surface.node) ?? 'Cube prompt',
            readOnly: this.#readOnly(session.active),
            commit: (source) => session.binding.commit(source),
            layout: (height) => {
                if (setCubePromptWidgetHeight(surface.widget, height + 20))
                    session.active?.geometryChanged();
            },
            regionAccent: this.#regions?.accent.current() ?? null,
            sceneQueue: this.#sceneQueue,
            promptControl: () => feedsPromptControl(session.node),
            loraCompatibility: () => this.#loraCompatibility(session.node),
            pickLora: this.#models ? (anchor) => this.#pickLora(anchor, session.node) : null,
            loraUpstream: () => promptUpstreamLoras(session.node, this.#loraCatalog),
            regionHover: (ordinal) => {
                try {
                    this.#regions?.hoverPrompt(session.node, ordinal);
                }
                catch (error) {
                    this.#report(error);
                }
            },
        });
        if (session.active)
            this.#present(session, session.active);
        void this.#loadCatalog(session).catch(this.#report);
    }
    /**
     * Mount a prompt editor showing a whole text file in `parent`, as the full-window wildcard and
     * list editor does, with every service a field's editor has.
     */
    async mountDocument(parent, file) {
        const { SugarPromptEditor, promptTagsPrepared } = await import('./runtime/SugarPromptRuntime.js');
        await promptTagsPrepared(this.#tagLists, this.#report);
        const editor = new SugarPromptEditor(this.#document, {
            ...this.#services(),
            place: (element) => parent.append(element),
            document: file.document,
            source: file.source,
            label: file.label,
            readOnly: false,
            commit: file.changed,
            layout: () => undefined,
            regionAccent: null,
            sceneQueue: null,
            promptControl: false,
            pickLora: null,
            loraUpstream: () => [],
            regionHover: () => undefined,
        });
        if (!this.#loraCatalog)
            this.#publishCatalog(await this.#catalog.load());
        if (this.#loraCatalog)
            editor.setLoraCatalog(this.#loraCatalog);
        return editor;
    }
    /** What every editor of this page shares: its services and the person's settings. */
    #services() {
        return {
            report: this.#report,
            menuFailed: (cause, detail) => {
                this.#notifications().push('error', 'Prompt action unavailable', detail);
                this.#report(cause);
            },
            clipboardRefused: () => this.#clipboardRefused(),
            appearance: this.appearance,
            wildcardCatalog: this.#wildcards?.catalog ?? null,
            modelCompletions: this.#modelCompletions,
            loraMenu: (backendValue) => {
                const item = this.#loraCatalog ? promptLoraModel(this.#loraCatalog, backendValue) : null;
                return item && this.#models ? this.#models.modelMenu(item) : [];
            },
            preferences: this.#preferences,
            spellcheck: this.#spellcheck,
            tagLists: this.#tagLists,
            booruPostLookup: this.#booruPostLookup,
        };
    }
    /** Open the model picker over the installed LoRAs and name the chosen one as a prompt writes it. */
    async #pickLora(anchor, node) {
        const item = await this.#models?.chooseModel('loras', 'Search LoRA', anchor, () => this.#loraCompatibility(node));
        return item ? promptLoraName(item.value) : null;
    }
    /** Follow the prompt's own Cube and encoder paths as the visible catalog changes. */
    #loraCompatibility(node) {
        return this.#catalogSnapshot
            ? comfyPromptModelCompatibilityContext(this.#app, node, promptControlEncoders(node), this.#catalogSnapshot)
            : null;
    }
    /** Load optional model metadata independently of initial component construction. */
    async #loadCatalog(session) {
        const snapshot = await this.#catalog.load();
        if (session.disposed)
            return;
        this.#publishCatalog(snapshot);
        this.#stopCatalog ??= this.#catalog.watch((next) => this.#publishCatalog(next), this.#report);
        if (this.#loraCatalog)
            session.editor?.setLoraCatalog(this.#loraCatalog);
    }
    /** Refresh installed identities and decoded media from the existing model catalog lifecycle. */
    #publishCatalog(snapshot) {
        if (snapshot !== this.#catalogSnapshot) {
            this.#catalogSnapshot = snapshot;
            const replaced = this.#loraCatalog;
            const images = replaced ? promptLoraMediaRevision(replaced) : 0;
            const catalog = preparePromptLoraCatalog(snapshot, this.#document.baseURI, (items) => {
                // Every prompt names its own LoRAs each time the catalog changes; each is named once.
                if (items.length)
                    void this.#catalog.prioritize(items, 'once').catch(this.#report);
            }, replaced ?? undefined, this.#search);
            this.#loraCatalog = catalog;
            const imagesChanged = catalog === replaced && promptLoraMediaRevision(catalog) !== images;
            for (const current of this.#sessions.values()) {
                if (imagesChanged)
                    current.editor?.refreshLoraMedia();
                else
                    current.editor?.setLoraCatalog(catalog);
            }
            for (const changed of [...this.#catalogWatchers])
                changed();
        }
    }
    /**
     * Hide only the native editing control while retaining its host-facing value contract.
     *
     * A person may already be typing in the textarea; the editor takes its focus and caret before
     * the textarea hides, or the rest of their typing would reach the page.
     */
    #present(session, surface) {
        if (!session.editor || session.disposed)
            return;
        const typing = surface.textarea.ownerDocument.activeElement === surface.textarea;
        session.editor.attach(surface.textarea);
        // The editor outlives a remount of its card; the node may have been retitled meanwhile.
        session.editor.setLabel(comfyNodeTitle(surface.node) ?? 'Cube prompt');
        if (typing)
            session.editor.takeFocusFrom(surface.textarea);
        if (!surface.textarea.hidden)
            surface.textarea.hidden = true;
        if (surface.textarea.style.getPropertyValue('display') !== 'none' ||
            surface.textarea.style.getPropertyPriority('display') !== 'important')
            surface.textarea.style.setProperty('display', 'none', 'important');
    }
    /** Native permissions remain authoritative across every presentation. */
    #readOnly(surface) {
        return (!surface ||
            surface.hostReadOnly() ||
            surface.textarea.readOnly ||
            surface.textarea.disabled ||
            isComfyWidgetDisabled(surface.widget));
    }
}
/** Report whether a node is still a member of the graph it names, independent of renderer DOM. */
function belongsToGraph(node) {
    const graph = comfyNodeGraph(node);
    if (!graph)
        return false;
    const nodes = preferredGraphNodes(graph);
    return !Array.isArray(nodes) || nodes.includes(node);
}
/** Keep late detached, inert or input-held preparations from taking a connected interactive editor. */
function availablePromptSurface(surface) {
    return (surface !== null &&
        surface.textarea.isConnected &&
        !surface.textarea.parentElement?.closest(`[inert],[hidden],[${SURFACE_INPUT_HELD_ATTRIBUTE}]`));
}
