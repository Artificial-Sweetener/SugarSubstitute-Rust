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
import type { PromptHeightMemory } from '../workflow/domain/WorkflowView.js';
import { comfyNodeGraph } from '../graph/ComfyNodeGraph.js';
import { preferredGraphNodes } from '../graph/GraphQuery.js';
import type { ComfyNode, ComfyWidget } from '../types/graph.js';
import type { ModelCatalogClient } from '../model_library/ModelCatalogClient.js';
import type { ModelCatalogSnapshot } from '../model_library/ModelCatalog.js';
import { PromptWidgetBinding } from './PromptWidgetBinding.js';
import { ComfyCanvasEditorKeyBoundary } from './ComfyCanvasEditorKeyBoundary.js';
import {
  preparePromptLoraCatalog,
  promptLoraMediaRevision,
  promptLoraModel,
  promptLoraName,
} from './PromptLoraCatalog.js';
import { comfyPromptModelCompatibilityContext } from '../model_library/ComfyModelCompatibilityContext.js';
import {
  feedsPromptControl,
  promptControlEncoders,
  promptUpstreamLoras,
} from './PromptControlSupport.js';
import type { PromptMenuPoint } from './runtime/SugarPromptRuntime.js';
import { promptModelCompletions } from './PromptModelCompletions.js';
import type { PromptModelGallery } from './PromptModelCompletions.js';
import type { ModelCompletionPopupHost } from '../../../sugarprompt/editor/src/model-completion-popup.js';
import { promptFieldLayout, registerPromptEditorSurfaceOwner } from './PromptEditorSurface.js';
import type { PromptEditorSurface, PromptEditorSurfaceOwner } from './PromptEditorSurface.js';
import type {
  PromptSceneQueue,
  SugarPromptEditor,
  SugarPromptMountOptions,
} from './runtime/SugarPromptRuntime.js';
import type { PromptDocument } from './runtime/PromptDocumentMode.js';
import type {
  LoraResourceAdapter,
  SpellcheckGateway,
} from '../../../sugarprompt/services/src/index.js';
import type { WildcardCatalogSource } from '../wildcards/application/WildcardLibrary.js';
import {
  defaultPreferenceSource,
  type PromptEditorPreferenceSource,
} from './PromptEditorPreferences.js';
import { noTagLists, type PromptTagListSource } from './PromptTagListSource.js';
import type { BooruPostLookup } from '../../../sugarprompt/services/src/booru/links.js';
import type { AppearanceSource } from '../surface/appearance/AppearanceState.js';
import { ComfyAdapter } from '../core/ComfyAdapter.js';
import { ToastService } from '../core/ToastService.js';
import { SURFACE_INPUT_HELD_ATTRIBUTE } from '../surface/motion/SurfaceInputHold.js';
import { clearCubePromptWidgetHeight } from '../surface/CubePromptWidgetHeightStore.js';

/** The regional owner that links prompt separators with the mask regions they name. */
export interface PromptRegionLinks {
  /** Report pointer hover of a prompt editor's separator, and null when it ends. */
  hoverPrompt(node: ComfyNode, ordinal: number | null): void;
  /** Let the regional owner highlight separators hovered in another view. */
  connectPrompts(editors: Pick<CubePromptEditorHost, 'highlightRegions'>): () => void;
  /** The theme accent, as `#rrggbb`, that separators rotate from like their mask regions. */
  readonly accent: { current(): string; subscribe(listener: () => void): () => void };
}

/** The live Comfy app whose graph canvas must not repaint for prompt keystrokes. */
export interface PromptCanvasHost {
  readonly app: unknown;
  readonly logger: Pick<Console, 'error'>;
  /** What prompt editors take from the workflow's execution owner. */
  readonly prompts?: {
    /** Queue one prompt scene of the workflow, for each editor's "Queue this scene". */
    readonly scenes: { queueScene: PromptSceneQueue };
    /** The user's wildcard folder, which editors decorate and complete from. */
    readonly wildcards: WildcardCatalogSource;
  };
  /** The person's prompt editor preferences, which every mounted editor follows. */
  readonly preferences?: PromptEditorPreferenceSource;
  /** The page's spellchecker, shared by every editor; without one prompts are not checked. */
  readonly spellcheck?: SpellcheckGateway | null;
  /** The person's enabled autocomplete lists; without them editors suggest bundled tags only. */
  readonly tagLists?: PromptTagListSource;
  /** Find the post a pasted Danbooru link names; without it a link pastes as written. */
  readonly booruPostLookup?: BooruPostLookup | null;
  /** The model library's gallery, in which editors show the LoRAs a typed name matches. */
  readonly models?: PromptModelGallery;
}

interface PromptSession {
  readonly node: ComfyNode;
  creating: boolean;
  creation: Promise<void>;
  creationError: unknown;
  readonly binding: PromptWidgetBinding;
  readonly surfaces: Set<PromptEditorSurface>;
  editor: SugarPromptEditor | null;
  active: PromptEditorSurface | null;
  disposed: boolean;
}

/** Share native documents while renderer mounts and workflow ownership remain explicit. */
export class CubePromptEditorHost implements PromptEditorSurfaceOwner {
  readonly #document: Document;
  readonly #search: ModelSearch;
  readonly #catalog: Pick<ModelCatalogClient, 'load' | 'watch' | 'prioritize'>;
  readonly #report: (error: unknown) => void;
  readonly #sessions = new Map<ComfyWidget, PromptSession>();
  readonly #retired = new WeakSet<ComfyWidget>();
  #configuring = false;
  readonly #restoreSurfaces = new Map<PromptEditorSurface, () => void>();
  #release: (() => void) | null = null;
  #regions: PromptRegionLinks | null = null;
  #releaseRegions: (() => void) | null = null;
  #catalogSnapshot: ModelCatalogSnapshot | null = null;
  #app: unknown;
  #loraCatalog: LoraResourceAdapter | null = null;
  /** Open surfaces drawing catalog models, told whenever the catalog they read changes. */
  readonly #catalogWatchers = new Set<() => void>();
  #stopCatalog: (() => void) | null = null;
  #canvasKeys: ComfyCanvasEditorKeyBoundary | null = null;
  #sceneQueue: PromptSceneQueue | null = null;
  #wildcards: WildcardCatalogSource | null = null;
  #preferences: PromptEditorPreferenceSource = defaultPreferenceSource;
  #spellcheck: SpellcheckGateway | null = null;
  #tagLists: PromptTagListSource = noTagLists;
  #booruPostLookup: BooruPostLookup | null = null;
  #stopWildcards: (() => void) | null = null;
  #modelCompletions: ModelCompletionPopupHost | null = null;
  #models: PromptModelGallery | null = null;
  #toasts: ToastService | null = null;

  /** Inject existing model catalog and feedback ownership. */
  constructor(
    document: Document,
    catalog: Pick<ModelCatalogClient, 'load' | 'watch' | 'prioritize'> &
      Partial<Pick<ModelCatalogClient, 'search'>>,
    report: (error: unknown) => void,
    private readonly appearance: AppearanceSource,
    private readonly promptHeight?: (field: string) => PromptHeightMemory,
  ) {
    this.#document = document;
    this.#catalog = catalog;
    this.#report = report;
    this.#search = catalog.search ?? new ModelSearch(report);
  }

  /** Use the host notification surface only when an editor action needs feedback. */
  #notifications(): ToastService {
    return (this.#toasts ??= new ToastService(new ComfyAdapter()));
  }

  /** Offer the native shortcut when browser permissions block the menu. */
  #clipboardRefused(): void {
    this.#notifications().push(
      'warn',
      'Clipboard unavailable',
      'The clipboard could not be used from the menu. Ctrl+C, Ctrl+X and Ctrl+V still work.',
    );
  }

  /** Enable prompt enhancement, regional links and the canvas key boundary before Cube fields render. */
  setup(regions: PromptRegionLinks | null = null, canvas: PromptCanvasHost | null = null): void {
    this.#release ??= registerPromptEditorSurfaceOwner(this.#document, this);
    const scenes = canvas?.prompts?.scenes;
    this.#sceneQueue ??= scenes ? (scene) => scenes.queueScene(scene) : null;
    this.#app = canvas?.app ?? this.#app;
    const models = canvas?.models;
    this.#models ??= models ?? null;
    this.#modelCompletions ??= models
      ? promptModelCompletions(
          models,
          (backendValue) =>
            this.#loraCatalog ? promptLoraModel(this.#loraCatalog, backendValue) : null,
          (changed) => {
            this.#catalogWatchers.add(changed);
            return () => this.#catalogWatchers.delete(changed);
          },
        )
      : null;
    const preferences = canvas?.preferences;
    if (preferences) this.#preferences = preferences;
    this.#spellcheck ??= canvas?.spellcheck ?? null;
    if (canvas?.tagLists) this.#tagLists = canvas.tagLists;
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
      const refresh = (): void => {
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
      this.#canvasKeys = new ComfyCanvasEditorKeyBoundary(canvas.app, this.#document, (error) =>
        canvas.logger.error('[SugarCubes] Prompt editor canvas key boundary unavailable.', {
          error,
        }),
      );
      this.#canvasKeys.install();
    }
    if (regions && !this.#regions) {
      this.#regions = regions;
      const releaseHover = regions.connectPrompts(this);
      const releaseAccent = regions.accent.subscribe(() => {
        const accent = regions.accent.current();
        for (const session of this.#sessions.values()) session.editor?.setRegionAccent(accent);
      });
      this.#releaseRegions = () => {
        releaseHover();
        releaseAccent();
      };
    }
  }

  /** Acquire a field presentation without duplicating its native editor or serialized value. */
  mount(surface: PromptEditorSurface): (() => void) | null {
    if (this.#retired.has(surface.widget)) {
      // Cards of a replaced workflow can re-render during their deferred teardown; keep them
      // native. A widget whose node is still in its graph once configuration ends was retained.
      if (this.#configuring || !belongsToGraph(surface.node)) return null;
      this.#retired.delete(surface.widget);
    }
    const hidden = surface.textarea.hidden;
    const display = surface.textarea.style.getPropertyValue('display');
    const priority = surface.textarea.style.getPropertyPriority('display');
    const restore = (): void => {
      if (
        hasCurrentComfyWidgetText(surface.widget) &&
        surface.textarea.value !== currentComfyWidgetValue(surface.widget)
      )
        surface.textarea.value = currentComfyWidgetValue(surface.widget);
      surface.textarea.hidden = hidden;
      if (display) surface.textarea.style.setProperty('display', display, priority);
      else surface.textarea.style.removeProperty('display');
    };
    this.#restoreSurfaces.set(surface, restore);
    let session = this.#sessions.get(surface.widget);
    if (!session) {
      const created: PromptSession = {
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
    if (!session.active || availablePromptSurface(surface)) session.active = surface;
    if (!session.editor && !session.creating) {
      session.creating = true;
      session.creation = this.#create(session, surface)
        .catch((error: unknown) => {
          session.creationError = error;
          this.#report(error);
        })
        .finally(() => {
          session.creating = false;
        });
    }
    if (session.active) this.#present(session, session.active);
    return () => {
      if (session.disposed) return;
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
        if (session.active) this.#present(session, session.active);
        else session.editor?.element.remove();
      }
    };
  }

  /** Refresh retained sessions and report workflow retirement to their renderer owner. */
  refresh(surface: PromptEditorSurface): boolean {
    const session = this.#sessions.get(surface.widget);
    if (!session || !session.surfaces.has(surface)) return false;
    session.editor?.refresh(session.binding.read(), this.#readOnly(session.active));
    if (session.active === surface) this.#present(session, surface);
    return true;
  }

  /**
   * Complete the active prompt components belonging to one identified presentation.
   *
   * A component the attached presentation does not render, such as the prompt of a card whose
   * fields follow a linked node, has no layout to publish, so the presentation does not wait on it.
   */
  async ready(root: HTMLElement): Promise<void> {
    await Promise.all(
      [...this.#sessions.values()]
        .filter((session) =>
          [...session.surfaces].some((surface) => root.contains(surface.textarea)),
        )
        .map(async (session) => {
          await session.creation;
          if (session.disposed) return;
          if (!session.editor)
            throw new Error('Prompt component construction failed.', {
              cause: session.creationError,
            });
          if (root.isConnected && session.editor.element.getClientRects().length === 0) return;
          await session.editor.whenPresented();
          if (!session.disposed && root.isConnected && !root.contains(session.editor.element))
            throw new Error('The prompt component is outside its owning presentation.');
        }),
    );
  }

  /** Show a region hovered in another view on the matching separator of these prompts' editors. */
  highlightRegions(prompts: ReadonlySet<ComfyNode>, ordinal: number | null): void {
    for (const session of this.#sessions.values())
      if (prompts.has(session.node)) session.editor?.highlightRegion(ordinal);
  }

  /** Retire native documents before replacing an entire workflow; the model catalog is app-wide. */
  beforeConfigureGraph(): void {
    this.#configuring = true;
    for (const [widget, session] of [...this.#sessions]) {
      this.#retired.add(widget);
      this.#retire(widget, session);
    }
  }

  /** End the configuration window; retained prompts can present their editor again. */
  afterConfigureGraph(): void {
    this.#configuring = false;
  }

  /** Release the document registration and every editor-owned resource. */
  dispose(): void {
    this.#release?.();
    this.#release = null;
    this.#canvasKeys?.dispose();
    this.#canvasKeys = null;
    this.#releaseRegions?.();
    this.#releaseRegions = null;
    this.#regions = null;
    if (!('search' in this.#catalog)) this.#search.dispose();
    this.#stopCatalog?.();
    this.#stopCatalog = null;
    this.#stopWildcards?.();
    this.#stopWildcards = null;
    this.#wildcards = null;
    this.beforeConfigureGraph();
  }

  /** Release one session's editor, value observation, measured height and borrowed surfaces. */
  #retire(widget: ComfyWidget, session: PromptSession): void {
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
    if (this.#sessions.get(widget) === session) this.#sessions.delete(widget);
  }

  /**
   * Load the bundled engine once and adapt the current shared model snapshot outside input.
   *
   * The editor mounts with the page's tag catalog, which a worker prepares; the native textarea
   * takes typing meanwhile, and the editor continues it.
   */
  async #create(session: PromptSession, surface: PromptEditorSurface): Promise<void> {
    const { SugarPromptEditor, promptTagsPrepared } = await import(
      './runtime/SugarPromptRuntime.js'
    );
    await promptTagsPrepared(this.#tagLists, this.#report);
    if (session.disposed || !session.active) return;
    const textarea = session.active.textarea;
    session.editor = new SugarPromptEditor(this.#document, {
      ...this.#services(),
      place: (element) => textarea.before(element),
      document: null,
      source: session.binding.read(),
      label: comfyNodeTitle(surface.node) ?? 'Cube prompt',
      readOnly: this.#readOnly(session.active),
      commit: (source) => session.binding.commit(source),
      ...promptFieldLayout(surface, this.promptHeight, () => session.active?.geometryChanged()),
      regionAccent: this.#regions?.accent.current() ?? null,
      sceneQueue: this.#sceneQueue,
      promptControl: () => feedsPromptControl(session.node),
      loraCompatibility: () => this.#loraCompatibility(session.node),
      pickLora: this.#models ? (anchor) => this.#pickLora(anchor, session.node) : null,
      loraUpstream: () => promptUpstreamLoras(session.node, this.#loraCatalog),
      regionHover: (ordinal) => {
        try {
          this.#regions?.hoverPrompt(session.node, ordinal);
        } catch (error: unknown) {
          this.#report(error);
        }
      },
    });
    if (session.active) this.#present(session, session.active);
    void this.#loadCatalog(session).catch(this.#report);
  }

  /**
   * Mount a prompt editor showing a whole text file in `parent`, as the full-window wildcard and
   * list editor does, with every service a field's editor has.
   */
  async mountDocument(
    parent: HTMLElement,
    file: {
      source: string;
      label: string;
      document: PromptDocument;
      changed(source: string): void;
    },
  ): Promise<SugarPromptEditor> {
    const { SugarPromptEditor, promptTagsPrepared } = await import(
      './runtime/SugarPromptRuntime.js'
    );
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
    if (!this.#loraCatalog) this.#publishCatalog(await this.#catalog.load());
    if (this.#loraCatalog) editor.setLoraCatalog(this.#loraCatalog);
    return editor;
  }

  /** What every editor of this page shares: its services and the person's settings. */
  #services(): Pick<
    SugarPromptMountOptions,
    | 'report'
    | 'menuFailed'
    | 'clipboardRefused'
    | 'appearance'
    | 'wildcardCatalog'
    | 'modelCompletions'
    | 'loraMenu'
    | 'preferences'
    | 'spellcheck'
    | 'tagLists'
    | 'booruPostLookup'
  > {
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
  async #pickLora(anchor: PromptMenuPoint, node: ComfyNode): Promise<string | null> {
    const item = await this.#models?.chooseModel('loras', 'Search LoRA', anchor, () =>
      this.#loraCompatibility(node),
    );
    return item ? promptLoraName(item.value) : null;
  }

  /** Follow the prompt's own Cube and encoder paths as the visible catalog changes. */
  #loraCompatibility(node: ComfyNode) {
    return this.#catalogSnapshot
      ? comfyPromptModelCompatibilityContext(
          this.#app,
          node,
          promptControlEncoders(node),
          this.#catalogSnapshot,
        )
      : null;
  }

  /** Load optional model metadata independently of initial component construction. */
  async #loadCatalog(session: PromptSession): Promise<void> {
    const snapshot = await this.#catalog.load();
    if (session.disposed) return;
    this.#publishCatalog(snapshot);
    this.#stopCatalog ??= this.#catalog.watch((next) => this.#publishCatalog(next), this.#report);
    if (this.#loraCatalog) session.editor?.setLoraCatalog(this.#loraCatalog);
  }

  /** Refresh installed identities and decoded media from the existing model catalog lifecycle. */
  #publishCatalog(snapshot: ModelCatalogSnapshot): void {
    if (snapshot !== this.#catalogSnapshot) {
      this.#catalogSnapshot = snapshot;
      const replaced = this.#loraCatalog;
      const images = replaced ? promptLoraMediaRevision(replaced) : 0;
      const catalog = preparePromptLoraCatalog(
        snapshot,
        this.#document.baseURI,
        (items) => {
          // Every prompt names its own LoRAs each time the catalog changes; each is named once.
          if (items.length) void this.#catalog.prioritize(items, 'once').catch(this.#report);
        },
        replaced ?? undefined,
        this.#search,
      );
      this.#loraCatalog = catalog;
      const imagesChanged = catalog === replaced && promptLoraMediaRevision(catalog) !== images;
      for (const current of this.#sessions.values()) {
        if (imagesChanged) current.editor?.refreshLoraMedia();
        else current.editor?.setLoraCatalog(catalog);
      }
      for (const changed of [...this.#catalogWatchers]) changed();
    }
  }

  /**
   * Hide only the native editing control while retaining its host-facing value contract.
   *
   * A person may already be typing in the textarea; the editor takes its focus and caret before
   * the textarea hides, or the rest of their typing would reach the page.
   */
  #present(session: PromptSession, surface: PromptEditorSurface): void {
    if (!session.editor || session.disposed) return;
    const typing = surface.textarea.ownerDocument.activeElement === surface.textarea;
    session.editor.attach(surface.textarea);
    // The editor outlives a remount of its card; the node may have been retitled meanwhile.
    session.editor.setLabel(comfyNodeTitle(surface.node) ?? 'Cube prompt');
    if (typing) session.editor.takeFocusFrom(surface.textarea);
    if (!surface.textarea.hidden) surface.textarea.hidden = true;
    if (
      surface.textarea.style.getPropertyValue('display') !== 'none' ||
      surface.textarea.style.getPropertyPriority('display') !== 'important'
    )
      surface.textarea.style.setProperty('display', 'none', 'important');
  }

  /** Native permissions remain authoritative across every presentation. */
  #readOnly(surface: PromptEditorSurface | null): boolean {
    return (
      !surface ||
      surface.hostReadOnly() ||
      surface.textarea.readOnly ||
      surface.textarea.disabled ||
      isComfyWidgetDisabled(surface.widget)
    );
  }
}

/** Report whether a node is still a member of the graph it names, independent of renderer DOM. */
function belongsToGraph(node: ComfyNode): boolean {
  const graph = comfyNodeGraph(node);
  if (!graph) return false;
  const nodes = preferredGraphNodes(graph);
  return !Array.isArray(nodes) || nodes.includes(node);
}

/** Keep late detached, inert or input-held preparations from taking a connected interactive editor. */
function availablePromptSurface(surface: PromptEditorSurface | null): boolean {
  return (
    surface !== null &&
    surface.textarea.isConnected &&
    !surface.textarea.parentElement?.closest(`[inert],[hidden],[${SURFACE_INPUT_HELD_ATTRIBUTE}]`)
  );
}
