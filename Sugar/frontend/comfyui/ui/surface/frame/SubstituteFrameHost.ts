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
/** Bind reversible host frame mounts to the existing workflow, mode and palette authorities. */
import { comfyCommandIds } from '../../core/ComfyCommandIds.js';
import { HostSurfaceObserver } from '../../core/HostSurfaceObserver.js';
import type { AccentThemeHost } from '../appearance/AccentThemeHost.js';
import type { HostColorScheme } from '../appearance/HostColorPalette.js';
import { InputModal } from '../../dialogs/InputModal.js';
import { subscribeVisualStyle } from '../appearance/VisualStyleBoundary.js';
import type { WorkflowSessionId } from '../../execution/domain/ExecutionIdentity.js';
import type { WorkflowSessionStore } from '../../execution/application/WorkflowSessionStore.js';
import type { WorkflowOutputActivity } from '../../execution/application/WorkflowOutputActivity.js';
import type { WorkflowProgressStore } from '../../execution/application/WorkflowProgressStore.js';
import type { CubeStackFrameControls } from '../stack/CubeStackHost.js';
import { SubstituteFrameMode } from './SubstituteFrameMode.js';
import { ComfyFrameWorkflowAdapter } from './ComfyFrameWorkflowAdapter.js';
import { declineComfyStartScreen } from './ComfyNewTabStart.js';
import { ClosedWorkflowHistory } from './ClosedWorkflowHistory.js';
import { SubstituteFrameView } from './SubstituteFrameView.js';
import { substituteFrameCss } from './SubstituteFrameStyles.js';
import { chromeTextSelectionCss, SELECTABLE_NOTE_TEXT } from './ChromeTextSelectionStyles.js';
import { graphToolbarCss } from './GraphToolbarStyles.js';
import { comfyMenuCss, comfyMenuThemeCss } from './ComfyMenuStyles.js';
import { readOwnedVisualStyle } from '../appearance/VisualStyleBoundary.js';
import { ComfySidebarTabs } from './ComfySidebarTabs.js';
import { SidebarPanelClose } from './SidebarPanelClose.js';
import { generationQueueSkinCss } from './GenerationQueueSkinStyles.js';
import type { QueueJobSeed } from './GenerationQueueRowMenu.js';
import { GenerationStripHost } from './GenerationStripHost.js';
import type { DraggedFiles } from '../../core/file_drag/DraggedFiles.js';
import { WorkflowFileTabDrop } from './WorkflowFileTabDrop.js';
import type { WorkflowTabDropTarget } from './WorkflowTabGhost.js';
import { SubstituteToolbarLayout } from './SubstituteToolbarLayout.js';
import { DesktopFramePresentation, type DesktopFrameReceipt } from './DesktopFramePresentation.js';
import { DesktopPresentationDefaults } from './DesktopPresentationDefaults.js';
import { desktopFrameCss } from './DesktopFrameStyles.js';
import { DesktopGraphBackdrop, browserGridTileDeriver } from './DesktopGraphBackdrop.js';
import { readPluginMode, subscribePluginMode } from '../../core/PluginMode.js';
import { PluginToolbarPlacement } from './PluginToolbarPlacement.js';
import { pluginFrameCss } from './PluginFrameStyles.js';

export interface SubstituteFrameHostOptions {
  readonly document: Document;
  readonly app: unknown;
  readonly palette: Pick<AccentThemeHost, 'theme' | 'subscribe'>;
  /** Applies the connected host's theme to Comfy's own palette for this document. */
  readonly hostColorScheme: HostColorScheme;
  readonly sessions: WorkflowSessionStore;
  readHostWorkflow(id: WorkflowSessionId): unknown;
  readonly activity: WorkflowOutputActivity;
  readonly progress: Pick<WorkflowProgressStore, 'read' | 'readActive' | 'subscribe'>;
  /** The host's ComfyUI: whether it can be started again now, and the request to do so. */
  readonly backend: {
    readonly canRestart: boolean;
    restart(): void;
    readonly canReload: boolean;
    reload(): void;
  };
  /** The names of files dragged over the window, when the host supplies them. */
  readonly draggedFiles: DraggedFiles;
  stackControls(): CubeStackFrameControls;
  openOverrides(trigger: HTMLElement): void;
  setOverridesInline(inline: boolean): void;
  /** Give the shown workflow a job's seeds; returns how many seed fields took one. */
  /** Remember the workflow on screen; the returned call gives it a job's seeds, or null once it left. */
  jobSeedAdoption(): (seeds: readonly QueueJobSeed[]) => number | null;
  /** End the presses of Run still handing prompts over; settles once none is on its way. */
  stopSending(): Promise<void>;
  /** Ask before something that cannot be undone; resolves true when the person agrees. */
  confirm(title: string, message: string, agree: string): Promise<boolean>;
  report(error: unknown): void;
  /** Record a failure a person can do nothing about, or was already told of in its own words. */
  diagnose(error: unknown): void;
}

/** Keep one frame lifetime independent of graph rendering, workflow contents and Rust chrome. */
export class SubstituteFrameHost {
  readonly mode = new SubstituteFrameMode();
  readonly #stops: (() => void)[] = [];
  readonly #style: HTMLStyleElement;
  /** ComfyUI's menus' token scope, which follows the style and palette. */
  readonly #menuStyle: HTMLStyleElement;
  readonly #desktop = new DesktopFramePresentation();
  readonly #closed = new ClosedWorkflowHistory();
  readonly #desktopDefaults: DesktopPresentationDefaults;
  readonly #graphBackdrop: DesktopGraphBackdrop;
  #presence: HostSurfaceObserver | null = null;
  #mount: HTMLElement | null = null;
  #native: HTMLElement | null = null;
  #nativeContent: HTMLElement | null = null;
  #view: SubstituteFrameView | null = null;
  readonly #renamePrompt: InputModal;
  #generation: GenerationStripHost | null = null;
  #fileTabDrop: WorkflowFileTabDrop | null = null;
  #sidebarClose: SidebarPanelClose | null = null;
  #stopStartScreen: (() => void) | null = null;
  #toolbarLayout: SubstituteToolbarLayout | null = null;
  #pluginToolbar: PluginToolbarPlacement | null = null;
  #adapter: ComfyFrameWorkflowAdapter | null = null;
  #stopWorkflow: (() => void) | null = null;
  #queued = false;
  #disposed = false;

  /** Prepare collaborators without choosing presentation before settings are restored. */
  constructor(private readonly options: SubstituteFrameHostOptions) {
    this.#desktopDefaults = new DesktopPresentationDefaults(options.app, options.report);
    this.#renamePrompt = new InputModal({
      adapter: {
        getDocument: () => options.document,
        getWindow: () => options.document.defaultView,
      },
    });
    this.#graphBackdrop = new DesktopGraphBackdrop({
      deriveGrid: browserGridTileDeriver(options.document),
      report: options.report,
    });
    this.#style = options.document.createElement('style');
    this.#style.id = 'sugarcubes-substitute-frame';
    this.#style.textContent =
      substituteFrameCss +
      generationQueueSkinCss +
      desktopFrameCss +
      pluginFrameCss +
      graphToolbarCss +
      comfyMenuCss +
      chromeTextSelectionCss;
    this.#menuStyle = options.document.createElement('style');
    this.#menuStyle.id = 'sugarcubes-substitute-frame-menus';
  }

  /** Configure one desktop document through the presentation protocol without persisting preferences. */
  configureDesktopFrame(configuration: unknown): DesktopFrameReceipt {
    if (this.#disposed) throw new Error('The SugarCubes frame lifetime has ended.');
    this.#desktop.configure(configuration);
    const receipt = this.#desktop.read();
    if (!receipt) throw new Error('Desktop frame configuration was not retained.');
    this.options.hostColorScheme.follow(receipt.darkTheme);
    this.mode.setDesktop(true);
    this.#desktopDefaults.apply();
    this.#reconcile();
    return this.#desktop.read() ?? receipt;
  }

  /** Read accepted desktop presentation without changing DOM, preferences, or workflow state. */
  readDesktopFrame(): DesktopFrameReceipt | null {
    const receipt = this.#desktop.read();
    return receipt
      ? Object.freeze({
          ...receipt,
          mounted: receipt.mounted && this.#view?.element.isConnected === true,
        })
      : null;
  }

  /** Subscribe to named host mounts and existing workflow and appearance owners only. */
  setup(): void {
    this.#stops.push(
      subscribePluginMode(this.options.document, () => this.#reconcile()),
      this.mode.subscribe(() => this.#reconcile()),
      this.options.palette.subscribe(() => this.#palette()),
      this.options.sessions.subscribe(() => this.#queue()),
      this.options.activity.subscribe(() => this.#queue()),
      this.options.progress.subscribe(() => this.#refreshProgress()),
      subscribeVisualStyle(this.options.document, () => {
        this.#unmount();
        this.#reconcile();
      }),
    );
    this.#presence = new HostSurfaceObserver(
      this.options.document.body,
      '.workflow-tabs-container',
      () => this.#queue(),
      { content: true, exclude: '.sc-substitute-frame' },
    );
    this.mode.setup(this.options.app);
    this.#reconcile();
    this.options.document.defaultView?.addEventListener('pagehide', this.dispose);
  }

  /** Restore native presentation and release only owned subscriptions and mounts. */
  readonly dispose = (): void => {
    this.#disposed = true;
    this.#unmount();
    this.#desktop.dispose();
    this.options.hostColorScheme.release();
    this.mode.setDesktop(false);
    this.#presence?.disconnect();
    for (const stop of this.#stops.splice(0)) stop();
    this.mode.dispose();
    this.#style.remove();
    this.#menuStyle.remove();
    this.options.document.documentElement.removeAttribute('data-sc-substitute-frame');
    this.options.document.defaultView?.removeEventListener('pagehide', this.dispose);
  };

  /** Coalesce host and workflow events without promoting popup activity into graph discovery. */
  #queue(): void {
    if (this.#queued || this.#disposed) return;
    this.#queued = true;
    queueMicrotask(() => {
      this.#queued = false;
      this.#reconcile();
    });
  }

  /** Replace visual presentation while retaining Comfy's mounted action and workflow owners. */
  #reconcile(): void {
    if (this.#disposed) return;
    const { document } = this.options;
    const plugin = readPluginMode(document);
    if (!this.mode.enabled && !plugin) {
      this.#unmount();
      this.#style.remove();
      this.#menuStyle.remove();
      document.documentElement.removeAttribute('data-sc-substitute-frame');
      return;
    }
    const native = document.querySelector<HTMLElement>(
      '.workflow-tabs-container .workflow-tabs-container',
    );
    // The tab row holding Comfy's strip: two levels up before Comfy 1.57, one from then on.
    const mount = native?.parentElement?.closest<HTMLElement>('.workflow-tabs-container') ?? null;
    if (!native || !mount) return;
    try {
      if (this.#mount !== mount || this.#native !== native) {
        this.#unmount();
        this.#attach(mount, native);
      }
      if (!this.#style.isConnected) document.head.append(this.#style);
      if (!this.#menuStyle.isConnected) document.head.append(this.#menuStyle);
      document.addEventListener('pointerdown', this.#keepNoteText, true);
      this.#view?.setPluginMode(plugin);
      if (plugin && !this.#pluginToolbar && this.#view && this.#generation)
        this.#pluginToolbar = new PluginToolbarPlacement(
          document,
          this.#view.element,
          this.#view.applicationMenu,
          this.#generation.element,
          () => this.#generation?.refreshPlacement(),
        );
      else if (!plugin && this.#pluginToolbar) {
        this.#pluginToolbar.dispose();
        this.#pluginToolbar = null;
      }
      if (!document.documentElement.hasAttribute('data-sc-substitute-frame'))
        document.documentElement.setAttribute('data-sc-substitute-frame', '');
      this.options.setOverridesInline(true);
      this.#settleClosed();
      this.#view?.update(this.#adapter?.read(this.options.sessions.read().open) ?? [], (id) =>
        this.options.activity.unread(id),
      );
      this.#palette();
      this.#refreshProgress();
      const desktop = this.#desktop.read();
      if (desktop?.mounted) this.#graphBackdrop.attach(this.options.app, desktop.darkTheme);
      else this.#graphBackdrop.detach();
    } catch (error: unknown) {
      this.options.report(error);
      this.#unmount();
      document.documentElement.removeAttribute('data-sc-substitute-frame');
    }
  }

  /**
   * Capture the requested tab, or all open tabs for a native menu command with unknown targets.
   * Keep the captured objects and tab order stable until dispatch.
   */
  #afterCapture(action: () => void, target?: WorkflowSessionId): void {
    const adapter = this.#adapter;
    if (!adapter) return;
    const before = this.options.sessions.read();
    if (before.loading) return;
    void adapter
      .snapshots(before.open, this.options.diagnose, target)
      .then((open) => {
        if (this.#adapter !== adapter) return;
        const after = this.options.sessions.read();
        if (
          after.loading ||
          after.active?.sessionId !== before.active?.sessionId ||
          after.open.length !== before.open.length ||
          before.open.some((tab, index) => {
            const now = after.open[index];
            return (
              now?.sessionId !== tab.sessionId ||
              now.generation !== tab.generation ||
              now.path !== tab.path
            );
          })
        )
          throw new Error('The open workflows changed. Choose the tab again.');
        this.#closed.capture(open);
        action();
      })
      .catch(this.options.report);
  }

  /**
   * Record captured workflows the host has now closed. Comfy announces a closed tab through
   * more than one owner, so the host's open workflows are compared whenever the frame refreshes
   * and again when the reopen action is about to be offered or used.
   */
  #settleClosed(): void {
    try {
      if (this.#adapter) this.#closed.settle(this.#adapter.opened());
    } catch (error: unknown) {
      this.options.report(error);
    }
  }

  /** Open the most recently closed workflow again; one that fails to open stays reopenable. */
  #reopen(): void {
    const adapter = this.#adapter;
    this.#settleClosed();
    const record = adapter ? this.#closed.take() : null;
    if (!adapter || !record) return;
    void adapter.reopen(record).catch((error: unknown) => {
      this.#closed.restore(record);
      this.options.report(error);
    });
  }

  /** Bind typed intents once per native frame replacement. */
  #attach(mount: HTMLElement, native: HTMLElement): void {
    this.#mount = mount;
    this.#native = native;
    this.#adapter = new ComfyFrameWorkflowAdapter(
      this.options.app,
      native,
      (name, validate) =>
        this.#renamePrompt.open({
          title: 'Rename workflow',
          label: 'Name',
          initialValue: name,
          confirmLabel: 'Rename',
          normalizeValue: (value) => value.trim(),
          validate,
        }),
      this.options.readHostWorkflow,
    );
    this.#stopWorkflow = this.#adapter.subscribe(() => this.#queue());
    const command = (id: string): void => {
      void this.#adapter?.command(id).catch(this.options.report);
    };
    const sidebar = new ComfySidebarTabs(this.options.document, this.options.app);
    this.#view = new SubstituteFrameView(this.options.document, {
      backend: this.options.backend,
      sidebar,
      workflows: {
        activate: (id) => this.#adapter?.activate(id, this.options.sessions.read().open),
        close: (id) =>
          this.#afterCapture(() => this.#adapter?.close(id, this.options.sessions.read().open), id),
        menu: async (id) => {
          if (!this.#adapter) throw new Error('Comfy workflow controls are unavailable.');
          const entries = await this.#adapter.menu(
            id,
            this.options.sessions.read().open,
            this.options.report,
          );
          // Any of Comfy's tab actions may close workflows, so each one captures them first.
          return entries.map((entry) => {
            const select = entry.select;
            if (!select) return entry;
            return { ...entry, select: () => this.#afterCapture(select) };
          });
        },
        reopen: () => this.#reopen(),
        reopenAvailable: () => {
          this.#settleClosed();
          return this.#closed.available;
        },
        reorder: (from, to) => this.#adapter?.reorder(from, to),
        create: () => command(comfyCommandIds.newBlankWorkflow),
        report: this.options.report,
      },
      command,
      stack: this.options.stackControls(),
      openOverrides: this.options.openOverrides,
      report: this.options.report,
    });
    // Hide what the row holds of Comfy's own, whether that is a wrapper or the strip itself.
    let content = native;
    while (content.parentElement && content.parentElement !== mount)
      content = content.parentElement;
    this.#nativeContent = content;
    content.setAttribute('data-sc-frame-native', '');
    mount.append(this.#view.element);
    this.#desktop.attach(mount);
    const tabDrop: WorkflowTabDropTarget = {
      ...this.#view.tabDropPreview,
      placement: (index) => {
        const adapter = this.#adapter;
        const place = adapter?.placement(index);
        return (workflow) => {
          if (adapter !== this.#adapter) return;
          try {
            place?.(workflow);
          } catch (error: unknown) {
            this.options.report(error);
          }
        };
      },
    };
    this.#generation = new GenerationStripHost(
      this.options.document,
      this.#view.element,
      this.options.app,
      this.options.report,
      this.options.diagnose,
      this.options.jobSeedAdoption,
      this.options.confirm,
      tabDrop,
      this.options.progress,
      () => this.options.progress.read(this.options.sessions.presentation()).visible,
      () => this.options.stopSending(),
    );
    this.#sidebarClose = new SidebarPanelClose(this.options.document, () => {
      const open = sidebar.active();
      if (open) sidebar.toggle(open);
    });
    this.#sidebarClose.setup();
    this.#stopStartScreen = declineComfyStartScreen(
      this.options.document,
      () => this.#adapter?.openTabs() ?? [],
    );
    this.#fileTabDrop = new WorkflowFileTabDrop({
      document: this.options.document,
      dragged: this.options.draggedFiles,
      tabBar: tabDrop,
    });
    this.#fileTabDrop.setup();
    this.#toolbarLayout = new SubstituteToolbarLayout(
      this.options.document,
      this.#view.element,
      this.#view.progressElement,
    );
  }

  /** Refresh only the retained progress tracks for the currently presented workflow. */
  #refreshProgress(): void {
    this.#view?.updateProgress(this.options.progress.read(this.options.sessions.presentation()));
  }

  /** Project accepted palette facts without adding a theme observer or renderer dependency. */
  #palette(): void {
    const { color, dark } = this.options.palette.theme;
    const menus = comfyMenuThemeCss(readOwnedVisualStyle(this.options.document), dark);
    if (this.#menuStyle.textContent !== menus) this.#menuStyle.textContent = menus;
    this.#view?.setPalette(color, dark);
    this.#generation?.setPalette(dark);
    this.#pluginToolbar?.setPalette(dark);
  }

  /**
   * A press on a markdown note's text selects it, as content does in the frame. Comfy's card
   * takes any press that reaches it as the start of a drag of the node, so the press stops here;
   * the note still moves by its header.
   */
  readonly #keepNoteText = (event: Event): void => {
    if (event.target instanceof Element && event.target.closest(SELECTABLE_NOTE_TEXT))
      event.stopPropagation();
  };

  /** Retire the view while preserving host controls, workflow state and saved preferences. */
  #unmount(): void {
    this.options.document.removeEventListener('pointerdown', this.#keepNoteText, true);
    this.#renamePrompt.close(null);
    this.#graphBackdrop.detach();
    this.#desktop.detach();
    this.#pluginToolbar?.dispose();
    this.#pluginToolbar = null;
    this.options.setOverridesInline(false);
    this.#toolbarLayout?.dispose();
    this.#toolbarLayout = null;
    this.#generation?.dispose();
    this.#generation = null;
    this.#sidebarClose?.dispose();
    this.#sidebarClose = null;
    this.#stopStartScreen?.();
    this.#stopStartScreen = null;
    this.#fileTabDrop?.dispose();
    this.#fileTabDrop = null;
    this.#stopWorkflow?.();
    this.#stopWorkflow = null;
    this.#view?.dispose();
    this.#nativeContent?.removeAttribute('data-sc-frame-native');
    this.#nativeContent = null;
    this.#mount = null;
    this.#native = null;
    this.#view = null;
    this.#adapter = null;
  }
}
