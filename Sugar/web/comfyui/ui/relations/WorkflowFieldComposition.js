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
import { RelationHostLifecycle } from './RelationHostLifecycle.js';
import { AppearanceHost } from '../surface/appearance/AppearanceHost.js';
import { OwnedSurfaceAppearance } from '../surface/appearance/OwnedSurfaceAppearance.js';
import { WorkflowEditorNavigationHost } from '../surface/WorkflowEditorNavigationHost.js';
import { SubstituteFrameHost } from '../surface/frame/SubstituteFrameHost.js';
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
import { unsavedWorkWords } from '../core/session_notice/UnsavedWorkNotice.js';
import { EmbeddedCanvasConnection } from '../core/embedded/EmbeddedCanvasConnection.js';
import { MemoryBudgetSettings } from '../settings/MemoryBudgetSettings.js';
import { CanvasRendererSettings } from '../settings/CanvasRendererSettings.js';
import { WhatsNewPresenter, } from '../core/release_notes/WhatsNewPresenter.js';
import { WhatsNewModal } from '../dialogs/WhatsNewModal.js';
import { ConfirmDialog } from '../dialogs/ConfirmDialog.js';
import { WhatsNewSeenSetting } from '../settings/WhatsNewSeenSetting.js';
import { registerPromptEditingSettings } from '../prompt_editor/PromptEditingSettings.js';
/** Share seed reuse across actual native field mounts and the override toolbar. */
export function createWorkflowFieldHost(options) {
    const embedded = new EmbeddedPresentation();
    const hostAccent = new HostAccent();
    const host = new HostDescriptionState();
    // Ordinary text fields take SugarCubes' edit menu where the host lets SugarCubes own it.
    const textMenus = new TextFieldEditMenu(options.document, host, options.reportPresentationError);
    const updates = new UpdateSourceSlot();
    const draggedFiles = new DraggedFiles();
    const confirm = (title, message, confirmLabel, withdrawn) => {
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
        confirm: (title, message, label, withdrawn) => ComfyMasonryErrors.afterDetails(options.document, withdrawn, () => confirm(title, message, label, withdrawn)),
        toast: (severity, summary, detail) => options.hostNotices.pushToast(severity, summary, detail),
        standingToast: (severity, summary, detail) => options.hostNotices.pushStandingToast(severity, summary, detail),
        report: options.reportPresentationError,
    });
    const lostParts = new LostPartReload();
    options.subscribeConnection((connected) => lostParts.connection(connected));
    const updateReport = new HostUpdateReport();
    const fileChoice = new HostFileChoice();
    const whatsNew = new WhatsNewPresenter(new WhatsNewModal({ document: options.document }), seenReleases(options.app, options.reportPresentationError), options.reportPresentationError);
    const canvas = new EmbeddedCanvasConnection();
    const relations = new RelationHostLifecycle({
        ...options,
        reportError: options.reportRelationError,
        appearance: () => ownedAppearance,
    });
    const appearance = new AppearanceHost({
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
        jobSeedAdoption: () => relations.jobSeeds.forShownWorkflow(() => {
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
    function setupPresentation() {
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
        }
        else
            host.settle(DeclaredHost.standalone);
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
function seenReleases(app, report) {
    try {
        return new WhatsNewSeenSetting(app);
    }
    catch (error) {
        report(error);
        return { read: () => null, record: () => undefined };
    }
}
