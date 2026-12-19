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
/** Compose the adopted native editor for Cube fields while preserving its sole editing and drag owners. */
import { decodeModelPixels } from '../../model_library/ModelImagePresentation.js';
import { captureComfyWheel } from '../../core/ComfyWheelCapture.js';
import type { ContextMenuEntry } from '../../menus/ContextMenu.js';
import { mountEditor } from '../../../../sugarprompt/editor/src/index.js';
import { clipboardRefusalObserver } from './ClipboardRefusal.js';
import type {
  PromptEditorApi,
  EditorSnapshot,
  EditorLayoutMetrics,
} from '../../../../sugarprompt/editor/src/contracts.js';
import type { ModelCompletionPopupHost } from '../../../../sugarprompt/editor/src/model-completion-popup.js';
import type { FocusHandoff } from '../../../../sugarprompt/editor/src/focus-handoff-contracts.js';
import {
  LoraResourceSession,
  sameLoraResources,
  resolveFeatureProfile,
  prepareSceneQueue,
} from '../../../../sugarprompt/services/src/index.js';
import { loraScheduleText, parseScenes } from '../../../../sugarprompt/core/src/index.js';
import type {
  LoraCatalogItem,
  LoraResourceAdapter,
  LoraResourceSnapshot,
  WildcardCatalog,
  FeaturePreferences,
  FeatureProfile,
  SpellcheckGateway,
} from '../../../../sugarprompt/services/src/index.js';
import type { PromptEditorPreferenceSource } from '../PromptEditorPreferences.js';
import { promptLoraModel } from '../PromptLoraCatalog.js';
import { SugarPromptMenu } from './SugarPromptMenu.js';
import type { ModelCompatibilityContext } from '../../model_library/ModelCompatibility.js';
import { PromptCompletionCatalog } from './PromptCompletionCatalog.js';
import { PromptLoraScheduling } from './PromptLoraScheduling.js';
import { PromptCatalogAdmission } from './PromptCatalogAdmission.js';
import { PromptSearchPainter } from './PromptSearchPainter.js';
import { publishPromptSearch } from '../PromptSearchSurface.js';
import { SugarPromptTooltip } from './SugarPromptTooltip.js';
import { installSugarPromptStyles } from './SugarPromptStyles.js';
import type { AppearanceSource } from '../../surface/appearance/AppearanceState.js';
import { applyOwnedTheme } from '../../surface/appearance/ThemeService.js';
import { markComfyPromptInput } from './ComfyPromptInput.js';
import { PromptMountReadiness } from '../PromptMountReadiness.js';
import { followPromptTagCatalog, promptTagConfiguration } from './BundledPromptTags.js';
import type { PromptTagListSource } from '../PromptTagListSource.js';
import type { BooruPostLookup } from '../../../../sugarprompt/services/src/booru/links.js';
import {
  PromptLineGutter,
  promptDocumentKind,
  promptDocumentPreferences,
  type PromptDocument,
} from './PromptDocumentMode.js';
import type { SourceLineSnapshot } from '../../../../sugarprompt/editor/src/source-line-contracts.js';
import { createEditorField } from '../../surface/appearance/ControlFactory.js';
import type { EditorFieldControl } from '../../surface/appearance/EditorFieldControl.js';
import type { VisualStyle } from '../../surface/appearance/VisualStyle.js';
import { relocateControl } from '../../core/ControlPlacement.js';

/** Host callbacks carry committed source and measured geometry, never a second editable buffer. */
export interface SugarPromptMountOptions {
  /** Put the editor's element in the page: beside a field's textarea, or into a document pane. */
  readonly place: (element: HTMLElement) => void;
  /** The whole text file this editor shows, numbered and filling its pane; null for a field. */
  readonly document: PromptDocument | null;
  readonly source: string;
  readonly label: string;
  readonly readOnly: boolean;
  readonly commit: (source: string) => void;
  readonly layout: (height: number) => void;
  readonly report: (cause: unknown) => void;
  /** Show safe menu feedback and retain the original cause for diagnostics. */
  readonly menuFailed: (cause: unknown, detail: string) => void;
  /** Tell the person a clipboard command was refused, so a menu Paste never fails in silence. */
  readonly clipboardRefused: () => void;
  readonly appearance: AppearanceSource;
  /** Observe pointer hover of the prompt's separator ordinals, and null when it ends. */
  readonly regionHover: (ordinal: number | null) => void;
  /** The theme accent separators rotate from, or null for SugarPrompt's pinned palette. */
  readonly regionAccent: string | null;
  /** Queue one prompt scene of the workflow, or null when the host cannot queue scenes. */
  readonly sceneQueue: PromptSceneQueue | null;
  /** The wildcard folder's catalog when the editor mounts, or null before it was read. */
  readonly wildcardCatalog: WildcardCatalog | null;
  /** Whether this prompt reaches an encoder that loads the LoRAs written in it. */
  readonly promptControl: boolean | (() => boolean);
  readonly loraCompatibility?: () => ModelCompatibilityContext | null;
  /** The model library gallery that presents LoRA candidates, or null when it is unavailable. */
  readonly modelCompletions: ModelCompletionPopupHost | null;
  /**
   * Let a person pick an installed LoRA from the model picker opened at a viewport point, and
   * resolve with the name a prompt writes for it; null when nothing was picked or it is unavailable.
   */
  readonly pickLora: ((anchor: PromptMenuPoint) => Promise<string | null>) | null;
  /** The model rows for one installed LoRA, by its backend value; none when it is unknown. */
  readonly loraMenu: (backendValue: string) => readonly ContextMenuEntry[];
  /** The LoRAs loaded ahead of this prompt's encoder, as the current catalog describes them. */
  readonly loraUpstream: () => readonly LoraCatalogItem[];
  /** The person's prompt editor preferences, which a mounted editor follows as they change. */
  readonly preferences: PromptEditorPreferenceSource;
  /** The page's spellchecker, or null when prompts cannot be checked. */
  readonly spellcheck: SpellcheckGateway | null;
  /** The enabled autocomplete lists, whose tags suggestions and spellcheck follow. */
  readonly tagLists: PromptTagListSource;
  /** Find the post a pasted Danbooru link names, or null when posts cannot be looked up. */
  readonly booruPostLookup: BooruPostLookup | null;
}

/** The viewport rectangle a prompt menu was opened at. */
export interface PromptMenuPoint {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Queue one scene by its normalized key and report how the host admitted it. */
export type PromptSceneQueue = (scene: string) => Promise<'queued' | 'cancelled' | 'unavailable'>;

/** One field retains its native document across renderer presentations. */
export class SugarPromptEditor {
  readonly element: HTMLDivElement;
  readonly #api: PromptEditorApi;
  readonly #options: SugarPromptMountOptions;
  readonly #stopAppearance: () => void;
  readonly #stopPreferences: () => void;
  readonly #stopTagLists: () => void;
  readonly #gutter: PromptLineGutter | null;
  readonly #content: HTMLDivElement;
  readonly #readiness: PromptMountReadiness;
  #field: EditorFieldControl | null = null;
  #fieldStyle: VisualStyle | null = null;
  #resources: LoraResourceSession | null = null;
  #adapter: LoraResourceAdapter | null = null;
  #snapshot: EditorSnapshot | null = null;
  #disposed = false;
  #scheduled = false;
  #resourceKey = '';
  #resourceGeneration = 0;
  #resourceSnapshot: LoraResourceSnapshot | null = null;
  #resourceRevision = -1;
  /** What the editor last accepted, and for which source: what its chips show now. */
  #shown: { readonly resources: LoraResourceSnapshot; readonly revision: number } | null = null;
  #inspectionRevision = -1;
  #sceneQueueRevision = -1;
  #publishing = false;
  #pendingRefresh: { source: string; readOnly: boolean } | null = null;
  #refreshQueued = false;
  #committedSource: string;
  #regionAccent: string | null;
  #accentPending = false;
  #allocatedHeight: number | null = null;
  #menuPoint: PromptMenuPoint | null = null;
  readonly #scheduling: PromptLoraScheduling;
  #promptControl: boolean;
  readonly #completion: PromptCompletionCatalog;
  readonly #admission: PromptCatalogAdmission;
  #search: PromptSearchPainter | null = null;

  /** Mount all existing editing, rich projection, weight and Alt-reorder behavior through its public API. */
  constructor(document: Document, options: SugarPromptMountOptions) {
    installSugarPromptStyles(document);
    this.#options = options;
    this.#promptControl = this.#supportsScheduling();
    this.#completion = new PromptCompletionCatalog(() =>
      options.preferences.current().filterLoraCompletions
        ? (options.loraCompatibility?.() ?? null)
        : null,
    );
    this.#committedSource = options.source;
    this.element = document.createElement('div');
    this.element.className = 'sugarprompt-editor sc-cube-prompt-editor';
    this.element.dataset.scPromptEditor = '';
    this.element.dataset.scHostOpaque = '';
    // Comfy's ancestor capture handler requires this contract before descendants receive wheel input.
    captureComfyWheel(this.element);
    this.element.style.width = '100%';
    this.element.style.minHeight = options.document ? '0' : '128px';
    this.element.style.height = options.document ? '100%' : '128px';
    this.element.style.position = 'relative';
    if (options.document) this.element.classList.add('sc-prompt-document');
    this.#content = document.createElement('div');
    this.#readiness = new PromptMountReadiness();
    this.#content.style.cssText = 'width:100%;height:100%;min-width:0;min-height:0';
    options.place(this.element);
    this.#gutter = options.document ? new PromptLineGutter(this.element) : null;
    this.#applyAppearance();
    this.#stopAppearance = options.appearance.subscribeAppearance(() => this.#applyAppearance());
    this.#admission = new PromptCatalogAdmission(this.element, {
      catalog: (adapter) => this.#replaceLoraCatalog(adapter),
      media: () => this.#reopenResources(),
    });
    // Models loaded ahead of the encoder may change while the prompt is not being edited.
    this.element.addEventListener('focusin', () => this.#publishScheduling());
    for (const type of ['keydown', 'keyup', 'pointerdown', 'contextmenu', 'wheel']) {
      this.element.addEventListener(type, (event) => event.stopPropagation());
    }
    const preferences = options.preferences.current();
    // The editor shows and takes typing while the page's tag catalog is still being prepared.
    // One adoption keeps the suggestions it refreshes at the caret from a second replacement.
    const tags = followPromptTagCatalog(
      options.tagLists,
      (apply) => this.#admission.offerUpdate('tags', apply),
      (catalog) =>
        this.#api.updateHost({
          mode: 'preserve',
          configuration: promptTagConfiguration(catalog, options.spellcheck),
        }),
      options.report,
    );
    this.#stopTagLists = tags.stop;
    this.#api = mountEditor(this.#content, {
      source: options.source,
      menuPresentation: (root) =>
        new SugarPromptMenu(
          root,
          options.menuFailed,
          options.loraMenu,
          (open) => this.#admission.menuPresented(open),
          this.element,
          (left, top) => {
            this.#menuPoint = { left, top, width: 1, height: 1 };
          },
        ),
      tooltipTransport: (plane) => new SugarPromptTooltip(plane),
      label: options.label,
      placeholder: 'Write a prompt…',
      readOnly: options.readOnly,
      richRendering: true,
      featureProfile: this.#profile(preferences),
      wheelMode: preferences.wheelMode,
      ...(options.document
        ? {
            documentKind: promptDocumentKind(options.document),
            sourceLineChrome: {
              enabled: true,
              contentLeftInset: this.#gutter?.inset(options.source.split('\n').length) ?? 0,
            },
            onSourceLines: (lines: SourceLineSnapshot) => this.#numberLines(lines),
          }
        : {}),
      booruPostLookup: options.booruPostLookup,
      ...promptTagConfiguration(tags.initial, options.spellcheck),
      wildcardCatalog: options.wildcardCatalog,
      modelCompletionPopupHost: options.modelCompletions,
      fieldActionUtilities: options.pickLora
        ? { scheduleLora: (handoff) => this.#scheduleLora(handoff) }
        : null,
      clipboardObserver: clipboardRefusalObserver(options.clipboardRefused, options.report),
      onUpdate: (snapshot) => this.#observe(snapshot),
      onSearchRefresh: (request) => this.#search?.refresh(request),
      onLayout: (metrics) => this.#layout(metrics),
      loraMediaSource: (reference) => decodeModelPixels(reference.url, reference),
      onLoraMediaError: options.report,
      onRegionHover: options.regionHover,
      regionAccent: options.regionAccent,
    });
    this.#regionAccent = options.regionAccent;
    let filterLoras = preferences.filterLoraCompletions;
    this.#stopPreferences = options.preferences.subscribe((changed) => {
      if (this.#disposed) return;
      this.#admission.offerUpdate('preferences', () => {
        this.#api.setFeatureProfile(this.#profile(changed));
        this.#api.setWheelMode(changed.wheelMode);
        if (filterLoras !== changed.filterLoraCompletions) {
          filterLoras = changed.filterLoraCompletions;
          this.#api.refreshLoraCompletions();
        }
      });
    });
    this.#scheduling = new PromptLoraScheduling(
      this.#api,
      () => this.#promptControl,
      options.loraUpstream,
    );
    markComfyPromptInput(this.element);
    this.#search = new PromptSearchPainter(this.element, this.#api, options.report);
    publishPromptSearch(this.#search);
  }

  /** Number the visible lines, widening the gutter when the line count gains a digit. */
  #numberLines(lines: SourceLineSnapshot): void {
    const gutter = this.#gutter;
    if (this.#disposed || !gutter) return;
    // The editor reports lines while it mounts, before it is assigned; the first inset is its own.
    const inset = gutter.inset(this.#committedSource.split('\n').length);
    if (inset !== lines.chrome.contentLeftInset)
      this.#api.setSourceLineChrome({ enabled: true, contentLeftInset: inset });
    gutter.paint(lines, this.#content.querySelector('.cm-scroller'));
  }

  /** What this editor may offer under `preferences` and the services its host supplied. */
  #profile(preferences: FeaturePreferences): FeatureProfile {
    const document = this.#options.document;
    return resolveFeatureProfile(
      document ? promptDocumentPreferences(document, preferences) : preferences,
      {
        mode: document ? 'library' : 'workflow',
        loraScheduling: this.#promptControl,
        unavailableFeatures: [
          ...(this.#options.booruPostLookup ? [] : (['danbooru_url_import'] as const)),
          ...(this.#options.spellcheck ? [] : (['spellcheck'] as const)),
          ...(this.#options.pickLora ? [] : (['lora_picker'] as const)),
        ],
      },
    );
  }

  /** Preserve the native document and history when the host moves the same field to another presentation. */
  /** Announce the editor under the title its node has now. */
  setLabel(label: string): void {
    const content = this.element.querySelector('.cm-content');
    if (content && content.getAttribute('aria-label') !== label)
      content.setAttribute('aria-label', label);
  }

  attach(textarea: HTMLTextAreaElement): void {
    const parent = textarea.parentElement;
    if (!parent || parent === this.element.parentElement) return;
    relocateControl(this.element, parent, textarea);
  }

  /**
   * Continue where a person was typing in the native textarea this editor is replacing.
   *
   * The caret keeps its place when the textarea shows this editor's source, and goes to the end
   * otherwise. Focus moves before the textarea hides, so later keystrokes reach this editor
   * instead of the page.
   */
  takeFocusFrom(textarea: HTMLTextAreaElement): void {
    if (this.#disposed) return;
    const { source } = this.#api.snapshot();
    if (textarea.value === source) {
      const { selectionStart: start, selectionEnd: end } = textarea;
      if (textarea.selectionDirection === 'backward') this.#api.selectSource(end, start);
      else this.#api.selectSource(start, end);
    } else this.#api.selectSource(source.length);
    void this.#api.focus().catch(this.#options.report);
  }
  /** Adopt an external workflow value without normalizing stored source or echoing another widget edit. */
  refresh(source: string, readOnly: boolean): void {
    if (this.#disposed) return;
    this.#field?.setReadOnly(readOnly);
    const snapshot = this.#api.snapshot();
    if (source === this.#committedSource && readOnly === snapshot.readOnly) {
      this.#pendingRefresh = null;
      return;
    }
    this.#pendingRefresh = { source, readOnly };
    this.#queueRefresh();
  }

  /** Adopt a new catalog once the person is not using this prompt; the newest one wins. */
  setLoraCatalog(adapter: LoraResourceAdapter): void {
    if (this.#disposed) return;
    this.#admission.offerUpdate('completions', () => {
      this.#completion.present(this.#api, adapter.completionCatalog ?? null, (value) =>
        promptLoraModel(adapter, value),
      );
      this.#admission.offerCatalog(adapter);
    });
  }

  /** Show the current catalog's changed LoRA images on this prompt's chips. */
  refreshLoraMedia(): void {
    if (!this.#disposed && this.#adapter) this.#admission.offerMedia();
  }

  /** Replace one catalog lifetime; obsolete resource replies cannot update mounted chips. */
  #replaceLoraCatalog(adapter: LoraResourceAdapter): void {
    if (this.#disposed || this.#adapter === adapter) return;
    this.#adapter = adapter;
    this.#reopenResources();
    this.#publishScheduling();
  }

  /** Resolve this prompt's LoRA names again against the current catalog and its images. */
  #reopenResources(): void {
    const adapter = this.#adapter;
    if (this.#disposed || !adapter) return;
    const generation = ++this.#resourceGeneration;
    this.#resources?.dispose();
    this.#resourceKey = '';
    this.#resourceSnapshot = null;
    this.#resourceRevision = -1;
    this.#inspectionRevision = -1;
    this.#resources = new LoraResourceSession(adapter, (snapshot) => {
      if (generation === this.#resourceGeneration) this.#resourceChanged(snapshot);
    });
    this.#queueResources();
  }

  /** Republish the models loaded ahead of this prompt's encoder when they or the catalog changed. */
  #publishScheduling(): void {
    if (this.#disposed || !this.#adapter) return;
    const supported = this.#supportsScheduling();
    if (this.#promptControl !== supported) {
      this.#promptControl = supported;
      this.#api.setFeatureProfile(this.#profile(this.#options.preferences.current()));
    }
    this.#scheduling.publish();
  }

  #supportsScheduling(): boolean {
    const support = this.#options.promptControl;
    return typeof support === 'function' ? support() : support;
  }

  /** Insert the LoRA a person picks from the model picker, or hand the caret back unchanged. */
  async #scheduleLora(handoff: FocusHandoff): Promise<void> {
    const box = this.element.getBoundingClientRect();
    const anchor = this.#menuPoint ?? { left: box.left, top: box.bottom, width: 1, height: 1 };
    const name = await this.#options.pickLora?.(anchor);
    // The insertion keeps the handoff's caret; restoring it then returns focus to the prompt.
    if (!this.#disposed && name) this.#api.insertText(loraScheduleText(name, null), handoff);
    await handoff.restore();
  }

  /** Follow the wildcard folder: decorate and complete the wildcards it holds now. */
  setWildcardCatalog(catalog: WildcardCatalog | null): void {
    if (!this.#disposed)
      this.#admission.offerUpdate('wildcards', () => {
        this.#api.setWildcardCatalog(catalog);
      });
  }

  /** Recolour separators from a new theme accent, retrying after unfinished composition. */
  setRegionAccent(accent: string | null): void {
    if (this.#disposed) return;
    this.#regionAccent = accent;
    this.#accentPending = true;
    this.#applyRegionAccent();
  }

  /** Show the hover of a region hovered in another view on separator `ordinal`, or clear it. */
  highlightRegion(ordinal: number | null): void {
    if (!this.#disposed) this.#api.setLinkedRegionHover(ordinal);
  }

  /** Expose a source observation for host diagnostics and behavioral tests. */
  snapshot(): EditorSnapshot {
    return this.#api.snapshot();
  }

  /** Complete construction after the native editor publishes its mounted layout. */
  whenPresented(): Promise<void> {
    return this.#readiness.wait();
  }

  /** Release the exact native view, thumbnail decoders and outstanding catalog work. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#readiness.dispose();
    this.#admission.dispose();
    this.#stopAppearance();
    this.#stopPreferences();
    this.#stopTagLists();
    this.#gutter?.dispose();
    this.#resources?.dispose();
    this.#api.destroy();
    this.element.remove();
  }

  /** Publish committed changes only; selection and unfinished preedit never write workflow values. */
  #observe(snapshot: EditorSnapshot): void {
    markComfyPromptInput(this.element);
    const edited = snapshot.source !== this.#snapshot?.source;
    this.#snapshot = snapshot;
    if (edited && snapshot.focused && !snapshot.composing) this.#admission.sourceEdited();
    if (!snapshot.composing && !this.#publishing && !this.#pendingRefresh) {
      this.#committedSource = snapshot.source;
      this.#options.commit(snapshot.source);
    }
    if (this.#pendingRefresh) this.#queueRefresh();
    // Native dispatch is still in progress; adopt the accent after it settles.
    if (this.#accentPending && !snapshot.composing) queueMicrotask(() => this.#applyRegionAccent());
    this.#queueResources();
  }

  /** Apply the latest accent through the editor's configuration owner without touching source. */
  #applyRegionAccent(): void {
    if (
      this.#disposed ||
      !this.#accentPending ||
      this.#publishing ||
      this.#api.snapshot().composing
    )
      return;
    const outcome = this.#api.updateHost({
      mode: 'preserve',
      configuration: { regionAccent: this.#regionAccent },
    });
    if (outcome.status !== 'rejected') this.#accentPending = false;
  }

  /** Adopt external state after native dispatch, preserving newer host intent during unfinished composition. */
  #queueRefresh(): void {
    if (this.#refreshQueued || this.#disposed) return;
    this.#refreshQueued = true;
    queueMicrotask(() => {
      this.#refreshQueued = false;
      if (this.#disposed || !this.#pendingRefresh) return;
      const { source, readOnly } = this.#pendingRefresh;
      let snapshot = this.#api.snapshot();
      if (snapshot.composing && readOnly !== snapshot.readOnly) {
        this.#api.setReadOnly(readOnly);
        snapshot = this.#api.snapshot();
      }
      if (snapshot.composing) return;
      this.#pendingRefresh = null;
      this.#committedSource = source;
      if (source === snapshot.source && readOnly === snapshot.readOnly) return;
      this.#publishing = true;
      try {
        this.#api.updateHost(
          source === snapshot.source
            ? { mode: 'preserve', configuration: { readOnly } }
            : { mode: 'baseline', source, configuration: { readOnly } },
        );
      } finally {
        this.#publishing = false;
      }
    });
  }

  /** Coalesce semantic settlement outside native dispatch before preparing parsed resource names. */
  #queueResources(): void {
    if (this.#scheduled || this.#disposed) return;
    this.#scheduled = true;
    queueMicrotask(() => {
      this.#scheduled = false;
      const snapshot = this.#snapshot;
      if (this.#disposed || !snapshot || snapshot.composing || snapshot.semantics !== 'ready')
        return;
      this.#publishSceneQueue(snapshot);
      if (!this.#resources) return;
      if (this.#inspectionRevision !== snapshot.revision) {
        const inspected = this.#api.inspectStructure();
        if (inspected.status !== 'ready') return;
        this.#inspectionRevision = snapshot.revision;
        const key = JSON.stringify(inspected.loraResourceNames);
        if (key !== this.#resourceKey) {
          // The resolved models answer other names: resolve these before anything is published.
          this.#resourceKey = key;
          void this.#resources.warmupNames(inspected.loraResourceNames).catch(this.#options.report);
          return;
        }
      }
      this.#resourceChanged(this.#resources.snapshot());
    });
  }

  /**
   * Offer "Queue scene" for each scene this prompt authors, against its current source revision.
   *
   * Edits retire the published queue, so a prompt with scenes republishes once per settled
   * revision; a prompt without scenes publishes nothing.
   */
  #publishSceneQueue(snapshot: EditorSnapshot): void {
    const queue = this.#options.sceneQueue;
    if (!queue || snapshot.revision === this.#sceneQueueRevision) return;
    this.#sceneQueueRevision = snapshot.revision;
    const keys = [
      ...new Set(
        parseScenes(snapshot.source)
          .scenes.filter((scene) => !scene.marker.duplicate)
          .map((scene) => scene.marker.normalizedKey),
      ),
    ];
    if (!keys.length) return;
    const capability = prepareSceneQueue({
      revision: 'workflow',
      sourceRevision: snapshot.revision,
      queueableKeys: keys,
      queue: async (request) => ({ status: await queue(request.sceneKey) }),
    });
    this.#api.setSceneQueueHost({
      capability,
      observe: () => undefined,
      report: this.#options.report,
    });
  }

  /** Publish resource snapshots only against the current committed native source revision. */
  #resourceChanged(resources: LoraResourceSnapshot): void {
    if (this.#disposed || ['idle', 'loading', 'disposed'].includes(resources.status)) return;
    const snapshot = this.#api.snapshot();
    if (snapshot.composing) return;
    // Resolved models are published only for a source whose LoRA names they were resolved for;
    // a source not inspected yet is published once its queued inspection has run.
    if (this.#inspectionRevision !== snapshot.revision) return;
    if (resources === this.#resourceSnapshot && snapshot.revision === this.#resourceRevision)
      return;
    // A new catalog resolves the same names again, and nearly always to what the chips show
    // already. Publishing that would redraw the whole prompt for nothing.
    const unchanged =
      this.#shown?.revision === snapshot.revision &&
      sameLoraResources(this.#shown.resources, resources);
    if (unchanged || this.#api.setLoraResources(resources, snapshot.revision)) {
      this.#resourceSnapshot = resources;
      this.#resourceRevision = snapshot.revision;
      if (!unchanged) this.#shown = { resources, revision: snapshot.revision };
    }
  }

  /** Follow the accepted field design system without recreating the editable document. */
  #applyAppearance(): void {
    const { style, dark } = this.#options.appearance.appearance;
    this.element.dataset.scPromptStyle = style;
    if (style === 'photopro') this.element.style.removeProperty('color-scheme');
    else this.element.style.colorScheme = dark ? 'dark' : 'light';
    if (style === 'comfy') applyOwnedTheme(this.element, null);
    else applyOwnedTheme(this.element, dark, style);
    if (this.#fieldStyle !== style) {
      const previous = this.#field;
      const field = createEditorField(this.element.ownerDocument, style);
      this.element.append(field.root);
      field.attachEditor(this.#content);
      field.setReadOnly(this.#api?.snapshot().readOnly ?? this.#options.readOnly);
      previous?.root.remove();
      this.#field = field;
      this.#fieldStyle = style;
    }
  }

  /** Preserve native CSS-local geometry under both Comfy canvas transforms and ordinary masonry layout. */
  #layout(metrics: EditorLayoutMetrics): void {
    if (this.#disposed) return;
    // A document fills its pane; only a field sizes itself to its text.
    if (this.#options.document) {
      this.#readiness.publish(metrics.viewportWidth);
      return;
    }
    const height = Math.max(
      128,
      Math.min(320, Math.ceil(metrics.contentHeight + metrics.outerPadding)),
    );
    if (this.#allocatedHeight !== height) {
      this.#allocatedHeight = height;
      this.element.style.height = `${String(height)}px`;
      this.#options.layout(height);
    }
    this.#readiness.publish(metrics.viewportWidth);
  }
}
