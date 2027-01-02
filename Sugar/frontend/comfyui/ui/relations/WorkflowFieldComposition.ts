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
/** Compose native field appearance and relation policy around one submitted seed history. */
import { TextFieldEditMenu } from '../menus/TextFieldEditMenu.js';
import { RelationHostLifecycle, type RelationHostOptions } from './RelationHostLifecycle.js';
import { AppearanceHost } from '../surface/appearance/AppearanceHost.js';
import { OwnedSurfaceAppearance } from '../surface/appearance/OwnedSurfaceAppearance.js';
import { WorkflowEditorNavigationHost } from '../surface/WorkflowEditorNavigationHost.js';
import { SubstituteFrameHost } from '../surface/frame/SubstituteFrameHost.js';
import type { WorkflowSessionId } from '../execution/domain/ExecutionIdentity.js';
import type { WorkflowOutputActivity } from '../execution/application/WorkflowOutputActivity.js';
import type { WorkflowProgressStore } from '../execution/application/WorkflowProgressStore.js';
import type { CubeStackFrameControls } from '../surface/stack/CubeStackHost.js';
import { SettingsWorkspaceHost } from '../settings/SettingsWorkspaceHost.js';
import { EmbeddedPresentation } from '../core/embedded/EmbeddedPresentation.js';
import { HostAccent } from '../core/embedded/HostAccent.js';
import { HostDescriptionState } from '../core/embedded/HostDescriptionState.js';
import { UpdateSourceSlot } from '../core/updates/UpdateSource.js';
import { DraggedFiles } from '../core/file_drag/DraggedFiles.js';
import { ComfyMasonryErrors } from '../surface/ComfyMasonryErrors.js';
import { BackendOutageNotice } from '../core/backend/BackendOutageNotice.js';
import { backendWatchers } from '../core/backend/HostBackendLink.js';
import { LostPartReload } from '../core/backend/LostPartReload.js';
import { onComfyPartLost } from '../core/ComfyPageParts.js';
import { loadComfyPrimeIcons } from '../surface/ComfyPrimeIcons.js';
import { HostUpdateReport } from '../core/update_report/HostUpdateReportLink.js';
import { HostFileChoice } from '../core/file_choice/HostFileChoiceLink.js';
import { DeclaredHost } from '../core/embedded/PanelRuntime.js';
import { startEmbeddedPanel } from '../core/embedded/EmbeddedPanelHost.js';
import type { HostLine } from '../core/session_notice/HostSessionNoticeLink.js';
import { unsavedWorkWords } from '../core/session_notice/UnsavedWorkNotice.js';
import { EmbeddedCanvasConnection } from '../core/embedded/EmbeddedCanvasConnection.js';
import type { MemoryBudgetRegistry } from '../core/memory/MemoryBudgetRegistry.js';
import { MemoryBudgetSettings } from '../settings/MemoryBudgetSettings.js';
import { CanvasRendererSettings } from '../settings/CanvasRendererSettings.js';
import type { SettingsWorkspaceRoute } from '../settings/SettingsWorkspaceRoute.js';
import {
  WhatsNewPresenter,
  type SeenReleaseStore,
} from '../core/release_notes/WhatsNewPresenter.js';
import { WhatsNewModal } from '../dialogs/WhatsNewModal.js';
import { ConfirmDialog } from '../dialogs/ConfirmDialog.js';
import { WhatsNewSeenSetting } from '../settings/WhatsNewSeenSetting.js';
import type { PromptEditorPreferences } from '../prompt_editor/PromptEditorPreferences.js';
import { registerPromptEditingSettings } from '../prompt_editor/PromptEditingSettings.js';

export interface WorkflowFieldHostOptions
  extends Omit<RelationHostOptions, 'reportError' | 'appearance'> {
  reportRelationError(error: unknown): void;
  reportPresentationError(error: unknown): void;
  /** Record a presentation failure without showing it. */
  diagnosePresentationError(error: unknown): void;
  /** Shows what the host has to tell the person; each answers whether it reached them. */
  hostNotices: {
    pushLastingToast(severity: 'warn' | 'error', title: string, message: string): boolean;
    pushStandingToast(severity: 'warn', title: string, message: string): (() => void) | null;
    pushToast(severity: 'success' | 'info' | 'warn', title: string, message: string): void;
    showHostLine(line: HostLine): boolean;
  };
  readHostWorkflow(id: WorkflowSessionId): unknown;
  /** End the presses of Run still handing prompts over; settles once none is on its way. */
  stopSending(): Promise<void>;
  activity: WorkflowOutputActivity;
  progress: WorkflowProgressStore;
  stackControls(): CubeStackFrameControls;
  connected(): boolean;
  subscribeConnection(listener: (connected: boolean) => void): () => void;
  /** The page's cache registry, joined to a desktop host's memory budget when one exists. */
  memory: MemoryBudgetRegistry;
  /** The prompt editor's preferences, loaded and offered in Prompt Editing's settings. */
  promptPreferences: PromptEditorPreferences;
}

/** Share seed reuse across actual native field mounts and the override toolbar. */
export function createWorkflowFieldHost(options: WorkflowFieldHostOptions): {
  appearance: AppearanceHost;
  relations: RelationHostLifecycle;
  frame: SubstituteFrameHost;
  canvas: EmbeddedCanvasConnection;
  host: HostDescriptionState;
  /** The page's one update source; SugarCubes' own updater attaches here without a host one. */
  updates: UpdateSourceSlot;
  /** The page's one What's new view, for every product whose notes this page shows. */
  whatsNew: WhatsNewPresenter;
  /** The host's own file dialog, there while the page runs in a host that shows one. */
  fileChoice: HostFileChoice;
  settingsRoute: SettingsWorkspaceRoute;
  setupPresentation(): void;
} {
  const embedded = new EmbeddedPresentation();
  const hostAccent = new HostAccent();
  const host = new HostDescriptionState();
  // Ordinary text fields take SugarCubes' edit menu where the host lets SugarCubes own it.
  const textMenus = new TextFieldEditMenu(options.document, host, options.reportPresentationError);
  const updates = new UpdateSourceSlot();
  const draggedFiles = new DraggedFiles();
  const confirm = (
    title: string,
    message: string,
    confirmLabel: string,
    withdrawn?: AbortSignal,
  ): Promise<boolean> => {
    // A dialog is told which page it belongs to; without one it has nowhere to appear.
    const dialog = new ConfirmDialog({
      adapter: {
        getDocument: () => options.document,
        getWindow: () => options.document.defaultView,
      },
    });
    const answer = dialog.open({ title, message, confirmLabel });
    withdrawn?.addEventListener('abort', () => dialog.close(false), { once: true });
    return answer;
  };
  const backend = new BackendOutageNotice({
    confirm: (title, message, label, withdrawn) =>
      ComfyMasonryErrors.afterDetails(options.document, withdrawn, () =>
        confirm(title, message, label, withdrawn),
      ),
    toast: (severity, summary, detail) => options.hostNotices.pushToast(severity, summary, detail),
    standingToast: (severity, summary, detail) =>
      options.hostNotices.pushStandingToast(severity, summary, detail),
    report: options.reportPresentationError,
  });
  const lostParts = new LostPartReload();
  options.subscribeConnection((connected) => lostParts.connection(connected));
  const updateReport = new HostUpdateReport();
  const fileChoice = new HostFileChoice();
  const whatsNew = new WhatsNewPresenter(
    new WhatsNewModal({ document: options.document }),
    seenReleases(options.app, options.reportPresentationError),
    options.reportPresentationError,
  );
  const canvas = new EmbeddedCanvasConnection();
  const relations: RelationHostLifecycle = new RelationHostLifecycle({
    ...options,
    reportError: options.reportRelationError,
    appearance: () => ownedAppearance,
  });
  const appearance: AppearanceHost = new AppearanceHost({
    app: options.app,
    document: options.document,
    seedReuse: (node, name) => relations.seedReuse.field(node, name),
    exactSeeds: (node, name) => relations.exactSeeds.field(node, name),
    reportError: options.reportPresentationError,
    embedded,
    hostAccent,
    host,
  });
  const ownedAppearance = new OwnedSurfaceAppearance(options.document, appearance.state);
  const frame = new SubstituteFrameHost({
    app: options.app,
    document: options.document,
    palette: appearance.palette,
    hostColorScheme: appearance.hostColorScheme,
    sessions: options.sessions,
    readHostWorkflow: options.readHostWorkflow,
    activity: options.activity,
    progress: options.progress,
    draggedFiles,
    stackControls: options.stackControls,
    openOverrides: (trigger) => relations.openOverrideMenu(trigger),
    setOverridesInline: (inline) => relations.setOverridesInline(inline),
    jobSeedAdoption: () =>
      relations.jobSeeds.forShownWorkflow(() => {
        const shown = options.sessions.read().active;
        return shown ? `${shown.sessionId}:${String(shown.generation)}` : null;
      }),
    stopSending: () => options.stopSending(),
    confirm,
    backend,
    report: options.reportPresentationError,
    diagnose: options.diagnosePresentationError,
  });
  const editorNavigation = new WorkflowEditorNavigationHost({
    app: options.app,
    document: options.document,
    appearance: appearance.state,
    suspendOverrides: (suspended) => relations.setEditorActive(suspended),
    report: options.reportPresentationError,
  });
  const settingsWorkspace = new SettingsWorkspaceHost({
    app: options.app,
    document: options.document,
    mode: frame.mode,
    palette: appearance.palette,
    updates,
    whatsNew: () => whatsNew.open(),
    updateReport,
    report: options.reportPresentationError,
  });
  /** Mount field appearance and its frame/navigation presentation after native workspace setup. */
  function setupPresentation(): void {
    textMenus.setup();
    appearance.setup();
    frame.setup();
    relations.setupOverridePresentation(embedded);
    editorNavigation.setup();
    settingsWorkspace.setup();
    options.promptPreferences.setup();
    registerPromptEditingSettings(options.app, options.promptPreferences);
    // A stylesheet that brings a font makes the browser forget which fonts it has loaded.
    void loadComfyPrimeIcons(options.document).catch(options.diagnosePresentationError);
    const windowRef = options.document.defaultView;
    if (windowRef) {
      onComfyPartLost(windowRef, () => lostParts.lost());
      startEmbeddedPanel({
        window: windowRef,
        host,
        updates,
        releaseNotes: whatsNew,
        draggedFiles,
        backend: backendWatchers(backend, lostParts),
        updateReport,
        fileChoice,
        canvasRenderer: () => new CanvasRendererSettings(options.app),
        sessionNotice: {
          notSaved: (lost) => {
            const words = unsavedWorkWords(lost);
            return options.hostNotices.pushLastingToast('warn', words.title, words.message);
          },
          line: (line) => options.hostNotices.showHostLine(line),
        },
        presentation: embedded,
        hostAccent,
        canvas,
        memory: {
          registry: options.memory,
          preferences: () => new MemoryBudgetSettings(options.app),
        },
        connected: options.connected,
        subscribeConnection: options.subscribeConnection,
        report: options.reportPresentationError,
      });
    } else host.settle(DeclaredHost.standalone);
  }
  return {
    appearance,
    relations,
    frame,
    canvas,
    host,
    updates,
    whatsNew,
    fileChoice,
    settingsRoute: settingsWorkspace.sessionRoute,
    setupPresentation,
  };
}

/**
 * Keep seen versions in Comfy's settings; without them nothing counts as an update, so the
 * view opens only when the user asks for it.
 */
function seenReleases(app: unknown, report: (error: unknown) => void): SeenReleaseStore {
  try {
    return new WhatsNewSeenSetting(app);
  } catch (error: unknown) {
    report(error);
    return { read: () => null, record: () => undefined };
  }
}
