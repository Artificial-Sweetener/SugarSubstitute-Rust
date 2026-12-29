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
/** Compose shared canvas controls over one host-owned native output surface. */

import { StyledNumericSlider } from '../../surface/appearance/OwnedNumericSlider.js';
import type {
  CanvasSurfaceHost,
  CanvasSurfaceViewportState,
} from '../../../../../integrations/contracts/CanvasSurface.js';
import type { WorkflowPreview } from '../../execution/domain/WorkflowPreview.js';
import type {
  WorkflowSessionId,
  OutputSourceId,
} from '../../execution/domain/ExecutionIdentity.js';
import { applyCanvasAction } from '../application/CanvasActions.js';
import type { CanvasDisplayPlan } from '../application/CanvasDisplayPlan.js';
import { CanvasSourceNavigation } from '../application/CanvasSourceNavigation.js';
import { CanvasStatusPublisher } from '../application/CanvasStatusPublisher.js';
import { CanvasViewProjection } from '../application/CanvasViewProjection.js';
import { canvasInspectionSlot } from '../application/CanvasInspectionSlots.js';
import type { CanvasCatalogSnapshot } from '../domain/CanvasCatalog.js';
import type { CanvasRevealTarget } from '../domain/CanvasReveal.js';
import type { CanvasSourceSummary, CanvasSurfaceGeometry } from '../domain/CanvasViewPort.js';
import {
  mountCanvasOverlay,
  type MountedCanvasOverlay,
} from '../presentation/vue/CanvasOverlayRuntime.js';
import type { CanvasAttachmentOptions } from './CanvasAttachmentOptions.js';
import { CanvasMediaActions } from './CanvasMediaActions.js';
import { NativeCanvasReadiness } from './NativeCanvasReadiness.js';
import { CanvasPaneFailure } from '../domain/CanvasPaneFailure.js';
import { CanvasPreparationUnavailable } from '../domain/CanvasPreparation.js';
import { CanvasViewportKeyboard } from '../presentation/CanvasViewportKeyboard.js';
import { CanvasSurfaceGeometryObserver } from './CanvasSurfaceGeometryObserver.js';
import { CanvasSurfacePort } from './CanvasSurfacePort.js';
import { ensureCanvasViewportStyles } from './CanvasViewportStyles.js';
import { NativeCanvasActionSurface } from './NativeCanvasActionSurface.js';
import {
  nativeCanvasCommands,
  nativeCanvasComparison,
  nativeCanvasInput,
  nativeCanvasInspection,
  nativeCanvasOverview,
  nativeCanvasBackdrop,
  nativeCanvasBackdropLimit,
} from './NativeCanvasCapabilities.js';
import { NativeCanvasInspection } from './NativeCanvasInspection.js';
import { NativeCanvasOcclusions } from './NativeCanvasOcclusions.js';
import { NativeCanvasBackdrops } from './NativeCanvasBackdrops.js';
import {
  nativeConstructorSurface,
  nativeMaterialGeometrySnapshot,
} from './NativeCanvasDiagnostics.js';
import { NativeCanvasPendingReveal } from './NativeCanvasPendingReveal.js';
import { nativeCanvasAddressed, type NativeCanvasComparison } from './NativeCanvasDesired.js';
import { NativeCanvasOverview } from './NativeCanvasOverview.js';
import { canvasOverviewSceneCommand } from '../application/CanvasOverviewWindow.js';
import { nativeCanvasSnapshot } from './NativeCanvasSnapshot.js';
import { NativeCanvasPresentation } from './NativeCanvasPresentation.js';
import {
  nativeCanvasShowsThrough,
  type NativeCanvasPresentationStatus,
} from './NativeCanvasStatus.js';
import type { MemoryBudgetRegistry } from '../../core/memory/MemoryBudgetRegistry.js';
import type { CanvasEditHost } from '../../../../../integrations/contracts/CanvasEditing.js';
import {
  mountCanvasEditOverlay,
  type MountedCanvasEditOverlay,
} from '../../canvas_editing/presentation/CanvasEditOverlayRuntime.js';

/** Supply the negotiated host through the existing canvas capability registry. */
export interface NativeCanvasAttachmentOptions extends CanvasAttachmentOptions {
  readonly memory?: MemoryBudgetRegistry;
  nativeSurface(): CanvasSurfaceHost | null;
  /** Report that the host's first native discovery is still pending; absent means concluded. */
  surfacePending?(): boolean;
  /** Check the staged registry lease without granting active control or preview authority. */
  acceptsPreparation(): boolean;
  /** Resolve the canvas's editing host; the editing chrome shows while it presents a document. */
  editing?(): CanvasEditHost | null;
  /** Report whether the host's description declares that it takes every admitted acrylic region. */
  declaresBackdropRegions?(): boolean;
}

/** Retain controls and selection while the host draws the final images. */
export class NativeCanvasAttachment {
  readonly ready: Promise<void>;
  readonly #readiness: NativeCanvasReadiness;
  readonly viewport: HTMLDivElement;
  readonly port: CanvasSurfacePort;
  readonly #projection: CanvasViewProjection;
  readonly #status: CanvasStatusPublisher;
  readonly #media: CanvasMediaActions;
  readonly #native: NativeCanvasPresentation;
  readonly #inspection: NativeCanvasInspection;
  readonly #geometry: CanvasSurfaceGeometryObserver;
  #backdrops: NativeCanvasBackdrops | null = null;
  readonly #overlay: MountedCanvasOverlay;
  readonly #editing: MountedCanvasEditOverlay;
  readonly #stopView: () => void;
  readonly #stopTransfer: () => void;
  readonly #stopCamera: () => void;
  readonly #keyboard: CanvasViewportKeyboard;
  readonly #stopFocusRequests: () => void;
  readonly #stopRoute: () => void;
  /** Fixed per attachment; changed host capabilities rebuild the attachment. */
  readonly #comparison: boolean;
  /** Present only for a host that paints overview cells; fixed like the comparison flag. */
  readonly #overview: NativeCanvasOverview | null;
  readonly #reveal: NativeCanvasPendingReveal;
  #catalog: CanvasCatalogSnapshot;
  #sources: readonly CanvasSourceSummary[];
  #plan: CanvasDisplayPlan;
  #surface: CanvasSurfaceGeometry | null = null;
  #viewport: CanvasSurfaceViewportState | null = null;
  #preview = false;
  #presentation: NativeCanvasPresentationStatus = { state: 'empty', message: '' };
  /** Whether the presentation shows its native surface; empty, it draws nothing there. */
  #nativeShown = false;
  #ready = false;
  #disposed = false;
  readonly #constructorSurface: ReturnType<typeof nativeConstructorSurface>;

  /** Mount shared controls without constructing browser loaders, image layers, or decoders. */
  constructor(
    private readonly element: HTMLElement,
    private readonly options: NativeCanvasAttachmentOptions,
  ) {
    const catalog = options.catalog();
    if (!catalog || catalog.sessionId !== options.address.sessionId)
      throw new Error('Canvas workflow catalog is unavailable.');
    this.#catalog = catalog;
    this.#sources = Object.freeze(catalog.entries.map((entry) => entry.summary));
    this.#projection = new CanvasViewProjection(
      options.address.viewId,
      options.views,
      options.selection,
      options.inspections,
    );
    this.#plan = this.#projection.project(catalog);
    this.#comparison = nativeCanvasComparison(options.nativeSurface());
    const document = element.ownerDocument;
    ensureCanvasViewportStyles(document);
    this.viewport = document.createElement('div');
    this.viewport.className = 'sc-output-viewport';
    this.viewport.setAttribute('data-sc-canvas-geometry', '');
    const overlay = document.createElement('div');
    overlay.className = 'sc-output-overlay-root';
    const editing = document.createElement('div');
    element.append(this.viewport, overlay, editing);
    const host = options.nativeSurface();
    this.#constructorSurface = nativeConstructorSurface(host);
    this.#overview =
      host && nativeCanvasOverview(host)
        ? new NativeCanvasOverview(element, {
            ...options,
            host,
            geometry: () => this.#surface,
            select: (cell) => {
              if (!this.#disposed && options.accepts())
                options.selection.apply(
                  options.address.viewId,
                  this.#catalog,
                  canvasOverviewSceneCommand(cell) ?? {
                    type: 'select',
                    selection: cell.selection,
                  },
                );
            },
            changed: () => {
              if (this.#ready) this.#present();
            },
            accepts: () => !this.#disposed && options.accepts(),
            report: (error) => options.report(error, null),
          })
        : null;
    this.#status = new CanvasStatusPublisher(options.clock, () => this.#publish());
    this.#media = new CanvasMediaActions({
      read: () => this.#snapshot(),
      accepts: () => !this.#disposed && options.accepts() && !this.#native.replacing,
      ...(options.copy ? { copy: options.copy } : {}),
      ...(options.fileAction ? { fileAction: options.fileAction } : {}),
      ...(options.mediaProfile ? { profile: options.mediaProfile } : {}),
      ...(options.mediaCapabilities ? { capabilities: options.mediaCapabilities } : {}),
      ...(options.photoshop ? { photoshop: options.photoshop } : {}),
      entries: () => this.#catalog.entries,
    });
    const sources = new CanvasSourceNavigation({
      resources: { prepareSource: () => null, cancelPreparation: () => {} },
      selection: options.selection,
      read: () =>
        !this.#disposed && options.accepts() ? { plan: this.#plan, catalog: this.#catalog } : null,
      cells: () => [],
    });
    const surface = new NativeCanvasActionSurface(this.#media, (command, scope) =>
      this.#native.viewport(command, scope),
    );
    this.port = new CanvasSurfacePort(this.#snapshot(), {
      origin: document.location.origin,
      capabilities: {
        schema: 1,
        commands: [
          'reveal',
          'select',
          'select-source',
          'select-scene',
          'batch',
          'follow',
          // Opening uses the shared file action because the desktop host opens no browser windows.
          ...(options.fileAction ? (['open-media'] as const) : []),
          ...nativeCanvasCommands(options.nativeSurface()),
          ...this.#media.commands(),
        ],
      },
      accepts: () => !this.#disposed && options.accepts(),
      apply: (command, scope) =>
        applyCanvasAction(command, {
          link: (enabled) => this.#inspection.link(this.#plan, enabled),
          plan: this.#plan,
          catalog: this.#catalog,
          selection: options.selection,
          sources,
          snapshot: this.port.read(),
          surface,
          scope,
        }),
      geometry: (geometry) => this.#resize(geometry),
      release: () => this.dispose(),
      report: options.report,
    });
    this.#native = new NativeCanvasPresentation({
      address: options.address,
      clock: options.clock,
      previewFrame: options.previewFrame,
      hosted: () => this.#edit(),
      backdropChanged: () => {
        if (this.#ready && !this.#disposed) this.#publish();
      },
      acceptsPreparation: () => !this.#disposed && options.acceptsPreparation(),
      prepared: () => this.#readiness.complete(),
      host: options.nativeSurface,
      surfacePending: () => this.options.surfacePending?.() ?? false,
      accepts: () => !this.#disposed && options.accepts(),
      visible: (value) => {
        this.#nativeShown = value;
        this.#paintNative();
      },
      status: (value) => {
        this.#presentation = value;
        this.#paintNative();
        if (value.state === 'error' || value.state === 'unavailable')
          this.#readiness.fail(new CanvasPreparationUnavailable(value.message));
        if (this.#ready) this.#status.changed(true);
      },
      viewport: (value) => {
        this.#viewport = value;
        this.#inspection.observe(this.#plan, value, this.#preview);
        if (this.#ready) this.#status.changed(true);
      },
      preview: (value) => {
        this.#preview = value;
        if (this.#ready) this.#status.changed(true);
      },
      inspection: (item, compared) =>
        this.#inspection.restore(
          item,
          compared,
          canvasInspectionSlot(
            { sourceId: item.provenance.sourceId, batchIndex: item.batchIndex },
            item,
            this.#catalog,
          ),
        ),
      inputShown: () => this.#inputShown(),
      report: (error) => options.report(new CanvasPaneFailure(error), null),
    });
    this.#inspection = new NativeCanvasInspection({
      view: options.address.viewId,
      inspections: options.inspections,
      enabled: nativeCanvasInspection(host),
      viewport: (command, scope) => this.#native.viewport(command, scope),
      accepts: () => !this.#disposed && options.accepts(),
    });
    this.#stopCamera =
      host?.camera?.listen((change) => {
        if (nativeCanvasAddressed(options.address, change.address))
          this.#native.settled(change.selectionRevision, change.viewport);
      }) ?? (() => {});
    this.#stopTransfer =
      options.transferChanged?.(() => {
        this.#overview?.invalidateDrag();
        if (this.#ready) this.#status.changed(true);
      }) ?? (() => {});
    this.#reveal = new NativeCanvasPendingReveal({
      dispatch: (target) => this.#dispatchReveal(target),
      revision: () => options.views.read(options.address.viewId).revision,
      report: (error) => options.report(error, null),
    });
    this.#keyboard = new CanvasViewportKeyboard(this.viewport, this.port, options.report);
    this.viewport.addEventListener('pointerdown', this.#focusViewport);
    this.#stopFocusRequests = options.route?.subscribeFocus(this.#takeFocus) ?? (() => {});
    // The Input route withdraws the Output preview, which otherwise locks the viewer controls.
    this.#stopRoute = options.route?.subscribe(() => this.refresh()) ?? (() => {});
    this.#readiness = new NativeCanvasReadiness();
    this.ready = this.#readiness.ready;
    const cleanup: (() => void)[] = [
      () => this.#readiness.dispose(),
      () => this.#keyboard.dispose(),
      () => this.#reveal.drop(),
      () => this.viewport.removeEventListener('pointerdown', this.#focusViewport),
      this.#stopFocusRequests,
      this.#stopRoute,
      () => this.#native.dispose(),
      () => this.#inspection.dispose(),
      this.#stopCamera,
      () => this.#overview?.dispose(),
      () => this.#media.dispose(),
      () => this.#status.dispose(),
      () => this.port.dispose(),
      this.#stopTransfer,
    ];
    try {
      this.#overlay = mountCanvasOverlay(
        overlay,
        this.port,
        options.report,
        element,
        undefined,
        options.route ?? null,
      );
      cleanup.push(() => this.#overlay.dispose());
      this.#editing = mountCanvasEditOverlay({
        root: editing,
        scope: element,
        region: this.viewport,
        geometry: () => this.#surface,
        obstacles: () => this.#overlay.navigationBounds(),
        sliders: (document, option, input) => new StyledNumericSlider(document, option, input),
        report: (error) => options.report(error, null),
      });
      cleanup.push(() => this.#editing.dispose());
      if (nativeCanvasBackdrop(host)) {
        this.#backdrops = new NativeCanvasBackdrops(
          element,
          () => this.#publish(),
          nativeCanvasBackdropLimit(host, options.declaresBackdropRegions?.() === true),
        );
        cleanup.push(() => this.#backdrops?.dispose());
      }
      this.#geometry = new CanvasSurfaceGeometryObserver(
        this.viewport,
        options.frames,
        (geometry) => this.#observeGeometry(geometry),
        // The host routes OS gestures itself, around the web content the page reports covering it.
        nativeCanvasInput(host) ? new NativeCanvasOcclusions(element, this.viewport) : null,
        this.#backdrops,
      );
      cleanup.push(() => this.#geometry.dispose());
      this.#stopView = options.views.subscribe(options.address.viewId, () => this.refresh());
      cleanup.push(this.#stopView);
      this.#ready = true;
      this.#resize(this.#geometry.read());
      this.refresh();
      // This surface starts empty in the host; the route shows its Input document on it again.
      options.route?.surfaced();
    } catch (error: unknown) {
      this.#ready = false;
      this.#disposed = true;
      for (const stop of cleanup.reverse()) stop();
      options.views.releaseAttachment(options.address);
      element.replaceChildren();
      throw error;
    }
  }

  /**
   * Navigate graph-thumbnail inspection through the same shared selection authority.
   *
   * A staged candidate cannot accept commands until it commits, so it retains the latest reveal
   * and applies it once it accepts, like a browser attachment awaiting source preparation.
   */
  async reveal(target: CanvasRevealTarget): Promise<boolean> {
    if (this.#disposed) return false;
    if (this.options.accepts()) return await this.#dispatchReveal(target);
    if (!this.options.acceptsPreparation()) return false;
    return await this.#reveal.retain(target);
  }

  /** Reconcile the current workflow and its selected native output. */
  refresh(): void {
    if (
      !this.#ready ||
      this.#disposed ||
      !(this.options.accepts() || this.options.acceptsPreparation())
    )
      return;
    if (!this.#surface?.visible) this.#observeGeometry(this.#geometry.read());
    this.#edit();
    const catalog = this.options.catalog();
    if (!catalog || catalog.generation !== this.#catalog.generation) return;
    this.#catalog = catalog;
    this.#sources = Object.freeze(catalog.entries.map((entry) => entry.summary));
    this.#plan = this.#projection.project(catalog);
    const overview = this.#overview !== null && this.#plan.view.mode === 'overview';
    this.element.classList.toggle('sc-output-overview-mode', overview);
    this.#overview?.reconcile(catalog, this.#plan.view, overview);
    this.#present();
    this.#status.changed(true);
    if (this.options.accepts()) this.#reveal.apply();
  }

  /** Offer editing while the host presents this surface; before and after, it holds no document. */
  #edit(): void {
    if (!this.#ready) return;
    this.#editing.attach(this.#native.committed ? (this.options.editing?.() ?? null) : null);
  }

  /** Admit bytes only for this visible, committed view's authoritative source/run interest. */
  wants(session: WorkflowSessionId, generation: number, source: OutputSourceId): boolean {
    return (
      !this.#disposed &&
      this.#surface?.visible === true &&
      this.options.accepts() &&
      this.#catalog.result.context.sessionId === session &&
      this.#catalog.generation === generation &&
      (this.#overview && this.#plan.view.mode === 'overview'
        ? this.#overview.wants(source)
        : this.options.selection.allowsSourcePreview(
            this.options.address.viewId,
            this.#catalog,
            source,
          ) && this.#native.wants())
    );
  }

  /** Preserve original token/Blob custody while native transfer remains independent of browser decoding. */
  receive(preview: WorkflowPreview, blob: Blob): void {
    if (!this.wants(preview.sessionId, preview.generation, preview.sourceId)) return;
    const presenter =
      this.#plan.view.mode === 'overview' ? (this.#overview ?? this.#native) : this.#native;
    presenter.receive(preview, blob);
  }

  /**
   * Whether the host presents this attachment. Until the host commits it, it shows no native
   * pixels and holds the host's one staging slot, where it would hold back a replacement.
   */
  presented(): boolean {
    return this.#native.committed;
  }

  /** Report the transient overview allocation separately from host pixels. */
  diagnostics() {
    return {
      displayed: 0,
      pendingDecodes: 0,
      unknownLoads: 0,
      ...this.#overview?.diagnostics(),
      renderFrames: 0,
      ...this.#native.diagnostics(),
      constructorSurface: this.#constructorSurface,
      observedMaterial: this.#backdrops?.diagnostics() ?? null,
      currentGeometry: nativeMaterialGeometrySnapshot(this.#surface),
      materialReady: this.#native.backdropReady(this.#surface),
    };
  }

  /** Release the native surface and shared controls before retiring their view lease. */
  dispose(): Promise<void> {
    if (this.#disposed) return this.#native.dispose();
    this.#disposed = true;
    this.#ready = false;
    this.#readiness.dispose();
    this.#keyboard.dispose();
    this.#reveal.drop();
    this.viewport.removeEventListener('pointerdown', this.#focusViewport);
    this.#stopFocusRequests();
    this.#stopRoute();
    this.#stopView();
    this.#stopTransfer();
    this.#status.dispose();
    this.port.dispose();
    this.#geometry.dispose();
    this.#overlay.dispose();
    this.#editing.dispose();
    this.#media.dispose();
    const released = this.#native.dispose();
    this.#inspection.dispose();
    this.#stopCamera();
    this.#overview?.dispose();
    this.options.views.releaseAttachment(this.options.address);
    this.element.replaceChildren();
    this.element.classList.remove('sc-output-overview-mode');
    return released;
  }

  /** Dispatch a reveal through the shared command port, which requires committed acceptance. */
  async #dispatchReveal(target: CanvasRevealTarget): Promise<boolean> {
    const request = this.port.createRequest({ type: 'reveal', target }, this.port.read().revision);
    return (await this.port.dispatch(request)).status === 'applied';
  }

  /** Whether the route shows the Input document, whose camera then takes the viewer keys. */
  #inputShown(): boolean {
    return this.options.route?.read()?.route === 'input';
  }

  /** Give discrete viewer keys focus; the host routes native pointer gestures itself. */
  readonly #focusViewport = (event: PointerEvent): void => {
    if (event.button === 0 && event.target === this.viewport && this.options.accepts())
      this.viewport.focus({ preventScroll: true });
  };

  /**
   * Take keyboard focus when a card opens Input, as the press on the viewport would, so the
   * editing keys apply without first clicking the canvas. Only the committed attachment does.
   */
  readonly #takeFocus = (): void => {
    if (!this.#disposed && this.options.accepts()) this.viewport.focus({ preventScroll: true });
  };

  /** Measure hidden candidates without granting them committed control-port authority. */
  #observeGeometry(surface: CanvasSurfaceGeometry): void {
    if (this.options.acceptsPreparation()) this.#resize(surface);
    else this.port.updateSurface(this.options.address, surface);
    this.#publish();
  }

  /** Forward qualified geometry without constructing a browser drawing surface. */
  #resize(surface: CanvasSurfaceGeometry): void {
    // Unchanged measurements (e.g. a remeasure after the attachment's own render) are idle.
    if (this.#surface && JSON.stringify(this.#surface) === JSON.stringify(surface)) return;
    this.#surface = surface;
    this.#overview?.resize();
    this.#editing.geometryChanged();
    this.#present();
  }

  /**
   * Hand the current plan's A, optional B and divider, or its overview cells in their place, to
   * the native presentation owner. The overview paints its transient tile over the native grid.
   */
  #present(): void {
    if (this.#overview && this.#plan.view.mode === 'overview') {
      this.#native.update(this.#surface, null, null, null, this.#overview.cells);
      return;
    }
    const comparison = this.#comparison ? this.#plan.view.comparison : null;
    const secondary = this.#plan.secondary?.item;
    const pair: NativeCanvasComparison | null =
      comparison && secondary
        ? { item: secondary, orientation: comparison.orientation, split: comparison.split }
        : null;
    this.#native.update(this.#surface, this.#plan.primary?.item ?? null, this.#plan.preview, pair);
  }

  /** Let the native surface show through only while it draws something. */
  #paintNative(): void {
    const through = nativeCanvasShowsThrough(this.#nativeShown, this.#presentation);
    this.viewport.classList.toggle('sc-output-native', through);
  }

  /** Publish selection and actual native readiness to the shared overlay. */
  #publish(): void {
    if (!this.#ready || this.#disposed) return;
    this.#media.reconcile();
    this.port.publish(this.#snapshot());
  }

  /** Describe only capabilities and state supported by the current native surface. */
  #snapshot() {
    return nativeCanvasSnapshot({
      address: this.options.address,
      plan: this.#plan,
      catalog: this.#catalog,
      sources: this.#sources,
      connected: this.options.connected(),
      mediaActions: this.#media.profile(),
      itemActions: this.#media.itemActions(),
      photoshopAllAvailable: this.#media.photoshopAllAvailable(),
      presentation: this.#presentation,
      viewport: this.#viewport,
      preview: this.#preview,
      // Shared controls read a first snapshot before the native presentation owner exists.
      previewAvailable: this.#native?.previewAvailable ?? false,
      comparison: this.#comparison,
      overview: this.#overview !== null,
      nativeBackdrop: !nativeCanvasBackdrop(this.options.nativeSurface())
        ? 'unavailable'
        : this.#backdrops?.current && this.#native?.backdropReady(this.#surface)
          ? 'ready'
          : 'pending',
      input: this.#inputShown(),
    });
  }
}
