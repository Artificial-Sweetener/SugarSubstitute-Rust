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
/** Bind one browser document to negotiated host presentation and existing Comfy connectivity. */
import {
  DeclaredHost,
  HOST_CAPABILITIES,
  HOST_PROTOCOLS,
  PanelClientSession,
  isHostDescriptionMessage,
} from './PanelRuntime.js';
import type { HostDescriptionState } from './HostDescriptionState.js';
import type { EmbeddedPresentation } from './EmbeddedPresentation.js';
import type { HostAccent } from './HostAccent.js';
import { createUxpPanelTransport } from './UxpPanelTransport.js';
import { createNativePanelTransport } from './NativePanelTransport.js';
import { panelTransportPreference, type BrowserPanelTransport } from './BrowserPanelTransport.js';
import { EmbeddedPanelLayout } from './EmbeddedPanelLayout.js';
import type { EmbeddedCanvasConnection } from './EmbeddedCanvasConnection.js';
import type { MemoryBudgetRegistry } from '../memory/MemoryBudgetRegistry.js';
import { MemoryHostLink, type MemoryPreferenceSource } from '../memory/MemoryHostLink.js';
import { UpdatesHostLink } from '../updates/UpdatesHostLink.js';
import type { UpdateSourceSlot } from '../updates/UpdateSource.js';
import { HostReleaseNotesLink } from '../release_notes/HostReleaseNotesLink.js';
import type { ReleaseNotesHostAttachment } from '../release_notes/WhatsNewPresenter.js';
import {
  HostSessionNoticeLink,
  type SessionNoticePresenter,
} from '../session_notice/HostSessionNoticeLink.js';
import type { DraggedFiles } from '../file_drag/DraggedFiles.js';
import { HostBackendLink, type BackendWatcher } from '../backend/HostBackendLink.js';
import {
  HostUpdateReportLink,
  type UpdateReportWatcher,
} from '../update_report/HostUpdateReportLink.js';
import { HostFileDragLink } from '../file_drag/HostFileDragLink.js';
import { HostFileChoiceLink, type HostFileChoice } from '../file_choice/HostFileChoiceLink.js';
import {
  HostCanvasRendererLink,
  type CanvasRendererPreferences,
} from '../canvas_renderer/HostCanvasRendererLink.js';

/** Supply the browser lifetime without introducing another connection or preference owner. */
export interface EmbeddedPanelOptions {
  readonly window: Window;
  /** Settles on what the host declares; every host-dependent choice below reads it. */
  readonly host: HostDescriptionState;
  readonly presentation: EmbeddedPresentation;
  /** Receives the host's offered default accent under every preference policy. */
  readonly hostAccent?: HostAccent;
  readonly canvas?: EmbeddedCanvasConnection;
  /** The page's cache registry and the stored memory limit it reports to a desktop host. */
  readonly memory?: {
    readonly registry: MemoryBudgetRegistry;
    preferences(): MemoryPreferenceSource;
  };
  /** Receives the host's updater when the host declares `sugarcubes.updates`. */
  readonly updates?: UpdateSourceSlot;
  /** Receives the host's release notes when the host declares `sugarcubes.release-notes`. */
  readonly releaseNotes?: ReleaseNotesHostAttachment;
  /** Shows what the host has to tell about the session when it declares `sugarcubes.session-notice`. */
  readonly sessionNotice?: SessionNoticePresenter;
  /** Receives the names of files dragged over the window when the host declares `sugarcubes.file-drag`. */
  readonly draggedFiles?: DraggedFiles;
  /** Hears how the host's ComfyUI stands when the host declares `sugarcubes.backend`. */
  readonly backend?: BackendWatcher;
  /** Hears whether the host has an update report when it declares `sugarcubes.update-report`. */
  readonly updateReport?: UpdateReportWatcher;
  /** Gains the host's file dialog when the host declares `sugarcubes.file-choice`. */
  readonly fileChoice?: HostFileChoice;
  /** Makes the owner of the canvas device choice when the host serves `sugarcubes.canvas-renderer`. */
  readonly canvasRenderer?: () => CanvasRendererPreferences;
  connected(): boolean;
  subscribeConnection?(listener: (connected: boolean) => void): () => void;
  report(error: unknown): void;
}

/** Keep messaging active only while the owning SugarCubes document is alive. */
export class EmbeddedPanelHost {
  readonly #layout: EmbeddedPanelLayout;
  #stop: (() => void) | null = null;
  #stopConnection: (() => void) | null = null;
  #memory: MemoryHostLink | null = null;
  #updates: { readonly link: UpdatesHostLink; readonly detach: () => void } | null = null;
  #releaseNotes: { readonly link: HostReleaseNotesLink; readonly detach: () => void } | null = null;
  #sessionNotice: HostSessionNoticeLink | null = null;
  #fileDrag: HostFileDragLink | null = null;
  #backend: HostBackendLink | null = null;
  #updateReport: HostUpdateReportLink | null = null;
  #fileChoice: HostFileChoiceLink | null = null;
  #canvasRenderer: HostCanvasRendererLink | null = null;
  #stopHost: (() => void) | null = null;
  #timer: number | null = null;

  /** Receive an identified adapter transport after Comfy and presentation setup have succeeded. */
  constructor(
    private readonly options: EmbeddedPanelOptions,
    private readonly transport: BrowserPanelTransport,
  ) {
    this.#layout = new EmbeddedPanelLayout(options.window);
  }

  /** Listen before announcing readiness so synchronous host responses cannot be lost. */
  setup(): void {
    if (this.#stop) return;
    const client = new PanelClientSession(this.transport.session, {
      send: (message) => this.transport.send(message),
      apply: (presentation) => {
        const host = this.#declared();
        this.#layout.apply(presentation.resizeCornerSize);
        this.options.hostAccent?.set(presentation.accentColor ?? null);
        if (host.declares(HOST_CAPABILITIES.hostStyles))
          this.options.presentation.set(presentation);
        if (host.serves(HOST_PROTOCOLS.canvas)) {
          const connect = (): void =>
            this.options.canvas?.connect(this.transport, this.options.window, this.options.report, {
              masks: host.serves(HOST_PROTOCOLS.canvasMasks),
              packedOverview: host.declares(HOST_CAPABILITIES.packedOverview),
            });
          // The host fixes the canvas's device when the canvas is first used, so the canvas
          // waits until the host has heard which device was chosen.
          if (this.#canvasRenderer) this.#canvasRenderer.afterStated(connect);
          else connect();
        }
        return true;
      },
      connected: this.options.connected,
      report: this.options.report,
    });
    this.#stop = this.transport.subscribe((value) => {
      try {
        if (this.#describe(value)) return;
        client.receive(value);
      } catch (error: unknown) {
        this.options.report(error);
      }
    });
    let connected = this.options.connected();
    this.#stopConnection =
      this.options.subscribeConnection?.((value) => {
        if (connected === value) return;
        connected = value;
        if (value) this.options.canvas?.refresh();
        else this.options.canvas?.disconnected();
      }) ?? null;
    const ready = (): void => {
      try {
        client.ready();
      } catch (error: unknown) {
        this.options.report(error);
      }
    };
    this.#stopHost = this.options.host.subscribe(() => this.#joinHostServices());
    this.#joinHostServices();
    this.#timer = this.options.window.setInterval(ready, 1000);
    this.options.window.addEventListener('pagehide', this.dispose);
    ready();
  }

  /**
   * Settle this session's host description; report one that is ambiguous or contradicts the first.
   *
   * @returns Whether the value was a host description for this session.
   */
  #describe(value: unknown): boolean {
    if (!isHostDescriptionMessage(value) || value.session !== this.transport.session) return false;
    const declared = DeclaredHost.read(value);
    if (!declared) {
      this.options.report(
        new Error('The host described itself with a repeated protocol or capability.'),
      );
      this.options.host.settle(DeclaredHost.undeclared);
    } else if (!this.options.host.settle(declared))
      this.options.report(new Error('The host changed its description during the panel session.'));
    return true;
  }

  /** A configure without a prior description settles on a host that serves only the panel. */
  #declared(): DeclaredHost {
    const settled = this.options.host.read();
    if (settled) return settled;
    this.options.host.settle(DeclaredHost.undeclared);
    return DeclaredHost.undeclared;
  }

  /** Join each optional host protocol once the settled description declares it. */
  #joinHostServices(): void {
    // First: the host must hear the canvas device before anything here uses the canvas.
    this.#stateCanvasRenderer();
    this.#joinMemoryBudget();
    this.#watchHostUpdates();
    this.#watchHostReleaseNotes();
    this.#watchHostSessionNotice();
    this.#followHostFileDrags();
    this.#watchHostBackend();
    this.#watchHostUpdateReport();
    this.#offerHostFileChoice();
  }

  /** Offer the host's file dialog to the page once the host declares that it shows one. */
  #offerHostFileChoice(): void {
    if (
      this.#fileChoice ||
      !this.options.fileChoice ||
      !this.options.host.read()?.serves(HOST_PROTOCOLS.fileChoice)
    )
      return;
    this.#fileChoice = new HostFileChoiceLink(this.transport, this.options.report);
    this.#fileChoice.start();
    this.options.fileChoice.attach(this.#fileChoice);
  }

  /** Learn whether the host has an update report once the host declares that it says so. */
  #watchHostUpdateReport(): void {
    if (
      this.#updateReport ||
      !this.options.updateReport ||
      !this.options.host.read()?.serves(HOST_PROTOCOLS.updateReport)
    )
      return;
    this.#updateReport = new HostUpdateReportLink(
      this.transport,
      this.options.updateReport,
      this.options.report,
    );
    this.#updateReport.start();
  }

  /** Follow the ComfyUI the host runs once the host declares that it reports it. */
  #watchHostBackend(): void {
    const host = this.options.host.read();
    if (this.#backend || !this.options.backend || !host?.serves(HOST_PROTOCOLS.backend)) return;
    this.#backend = new HostBackendLink(this.transport, this.options.backend, this.options.report, {
      reload: host.declares(HOST_CAPABILITIES.reloadFrontend),
      restart: host.declares(HOST_CAPABILITIES.restartBackend),
    });
    this.#backend.start();
  }

  /** Learn what a dragged file is called once the host declares that it says so. */
  #followHostFileDrags(): void {
    if (
      this.#fileDrag ||
      !this.options.draggedFiles ||
      !this.options.host.read()?.serves(HOST_PROTOCOLS.fileDrag)
    )
      return;
    this.#fileDrag = new HostFileDragLink(this.transport, this.options.draggedFiles);
    this.#fileDrag.start();
  }

  /** Show the notice the host owes about the session once the host declares that it has them. */
  #watchHostSessionNotice(): void {
    const host = this.options.host.read();
    if (
      this.#sessionNotice ||
      !this.options.sessionNotice ||
      !host?.serves(HOST_PROTOCOLS.sessionNotice)
    )
      return;
    try {
      this.#sessionNotice = new HostSessionNoticeLink(
        this.transport,
        this.options.sessionNotice,
        this.options.report,
        // A host that also answers version two, whose notices include its own lines, says so.
        host.declares(HOST_CAPABILITIES.noticeLines) ? 2 : 1,
      );
      this.#sessionNotice.start();
    } catch (error: unknown) {
      this.options.report(error);
    }
  }

  /** Show the host's release notes in What's new once the host declares that it serves them. */
  #watchHostReleaseNotes(): void {
    const host = this.options.host.read();
    if (
      this.#releaseNotes ||
      !this.options.releaseNotes ||
      !host?.serves(HOST_PROTOCOLS.releaseNotes)
    )
      return;
    try {
      const link = new HostReleaseNotesLink(this.transport, this.options.report);
      this.#releaseNotes = { link, detach: this.options.releaseNotes.attachHost(link) };
      link.start();
    } catch (error: unknown) {
      this.options.report(error);
    }
  }

  /** Present the host's updater in the Updates entry once the host declares that it serves it. */
  #watchHostUpdates(): void {
    const host = this.options.host.read();
    if (this.#updates || !this.options.updates || !host) return;
    if (!host.serves(HOST_PROTOCOLS.updates)) return;
    // A host that also answers version two, which names its product, says so with a capability.
    const version = host.declares(HOST_CAPABILITIES.namedUpdates) ? 2 : 1;
    try {
      const link = new UpdatesHostLink(this.transport, this.options.report, version);
      this.#updates = { link, detach: this.options.updates.attach(link) };
      link.start();
    } catch (error: unknown) {
      this.options.report(error);
    }
  }

  /** Tell the host the chosen canvas device, and offer its devices, once it serves the protocol. */
  #stateCanvasRenderer(): void {
    if (
      this.#canvasRenderer ||
      !this.options.canvasRenderer ||
      !this.options.host.read()?.serves(HOST_PROTOCOLS.canvasRenderer)
    )
      return;
    try {
      this.#canvasRenderer = new HostCanvasRendererLink(
        this.transport,
        this.options.canvasRenderer(),
        this.options.report,
      );
      this.#canvasRenderer.start();
    } catch (error: unknown) {
      this.options.report(error);
    }
  }

  /** Join the desktop memory budget once the host declares that it serves it. */
  #joinMemoryBudget(): void {
    const host = this.options.host.read();
    if (this.#memory || !this.options.memory || !host?.serves(HOST_PROTOCOLS.memory)) return;
    try {
      this.#memory = new MemoryHostLink(
        this.transport,
        this.options.memory.registry,
        this.options.memory.preferences(),
        this.options.report,
      );
      this.#memory.start();
    } catch (error: unknown) {
      this.options.report(error);
    }
  }

  /** Retire subscriptions and restore saved preferences when the embedded document leaves. */
  readonly dispose = (): void => {
    this.#stop?.();
    this.#stop = null;
    this.#stopConnection?.();
    this.#stopConnection = null;
    this.#stopHost?.();
    this.#stopHost = null;
    this.#memory?.dispose();
    this.#memory = null;
    this.#updates?.detach();
    this.#updates?.link.dispose();
    this.#updates = null;
    this.#releaseNotes?.detach();
    this.#releaseNotes?.link.dispose();
    this.#releaseNotes = null;
    this.#sessionNotice?.dispose();
    this.#sessionNotice = null;
    this.#fileDrag?.dispose();
    this.#fileDrag = null;
    this.#backend?.dispose();
    this.#backend = null;
    this.#updateReport?.dispose();
    this.#updateReport = null;
    this.#canvasRenderer?.dispose();
    this.#canvasRenderer = null;
    if (this.#fileChoice) this.options.fileChoice?.attach(null);
    this.#fileChoice?.dispose();
    this.#fileChoice = null;
    if (this.#timer !== null) this.options.window.clearInterval(this.#timer);
    this.#timer = null;
    this.options.window.removeEventListener('pagehide', this.dispose);
    this.options.presentation.set(null);
    this.options.hostAccent?.set(null);
    this.options.canvas?.dispose();
    this.#layout.dispose();
  };
}

/**
 * Activate embedded presentation only for an identified application WebView.
 *
 * A page with no identified host settles on the standalone declaration at once.
 */
export function startEmbeddedPanel(options: EmbeddedPanelOptions): EmbeddedPanelHost | null {
  const transport = identifiedTransport(options.window);
  if (!transport) {
    options.host.settle(DeclaredHost.standalone);
    return null;
  }
  const host = new EmbeddedPanelHost(options, transport);
  host.setup();
  return host;
}

/** Find the one transport this navigation identifies, refusing an ambiguous transport choice. */
function identifiedTransport(windowRef: Window): BrowserPanelTransport | null {
  const kind = panelTransportPreference(windowRef.location.search);
  if (kind === 'invalid') return null;
  const native = createNativePanelTransport(windowRef);
  return kind === 'native' ? native : (native ?? createUxpPanelTransport(windowRef));
}
