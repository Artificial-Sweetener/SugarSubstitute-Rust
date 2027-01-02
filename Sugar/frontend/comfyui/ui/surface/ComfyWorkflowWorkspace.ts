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
/** Compose workflow view persistence and presentation adapters around one committed session boundary. */
import { WorkflowStartPage } from './WorkflowStartPage.js';
import { ComfyWorkflowPreviewIndex } from '../workflow/infrastructure/ComfyWorkflowPreviewIndex.js';
import {
  savedPathOfGeneration,
  WorkflowThumbnails,
} from '../workflow/application/WorkflowThumbnails.js';
import { ComfyWorkflowLibrary } from '../core/ComfyWorkflowOpening.js';
import { savedWorkflowPath } from '../core/ComfyWorkflowStore.js';
import type { ComfyUserFolder } from '../core/user_files/ComfyUserFolder.js';
import { ComfySettingMethods, comfySettingsRecord } from '../core/ComfyUiSettings.js';
import {
  ComfyCanvasHost,
  type ComfyCanvasHostOptions,
} from '../output_canvas/infrastructure/ComfyCanvasHost.js';
import {
  WorkflowMasonryHostLifecycle,
  type WorkflowMasonryHostLifecycleOptions,
} from '../surface/masonry/WorkflowMasonryHostLifecycle.js';
import { ComfyWorkflowViewPreferences } from '../workflow/infrastructure/ComfyWorkflowViewPreferences.js';
import { ComfyWorkflowChangeTracker } from '../workflow/infrastructure/ComfyWorkflowChangeTracker.js';
import { workflowOpensInMasonry } from '../workflow/infrastructure/ComfyWorkflowViewDocument.js';
import { OUTPUT_CANVAS_VISIBLE_SETTING } from '../output_canvas/infrastructure/ComfyCanvasPreferences.js';
import { WORKFLOW_MASONRY_DEFAULT_EDITOR_WIDTH } from './masonry/WorkflowMasonryLayout.js';
import { isRecord } from '../types/common.js';
import { WorkspaceConsole } from '../console/WorkspaceConsole.js';
import { ComfyDesktopSessionHost } from '../workflow/infrastructure/ComfyDesktopSessionHost.js';
import type { SettingsWorkspaceRoute } from '../settings/SettingsWorkspaceRoute.js';
import type { DesktopSessionFailedOperation } from '../workflow/domain/DesktopSession.js';
import { HOST_CAPABILITIES } from '../core/embedded/PanelRuntime.js';

/** Keep presentation lifecycle registration outside the host extension entry point. */
export class ComfyWorkflowWorkspace {
  readonly startPage: WorkflowStartPage;
  readonly #thumbnails: WorkflowThumbnails;
  #stopThumbnails: (() => void) | null = null;
  readonly canvas: ComfyCanvasHost;
  readonly masonry: WorkflowMasonryHostLifecycle;
  readonly console: WorkspaceConsole;
  /** The one owner of SugarCubes' contact with Comfy's workflow change tracker. */
  readonly changeTracker: ComfyWorkflowChangeTracker;
  readonly #presentation: ComfyWorkflowViewPreferences;
  readonly #desktop: ComfyDesktopSessionHost | null;

  /** Inject existing runtime and surface collaborators without reproducing their policies. */
  constructor(
    private readonly options: Omit<
      ComfyCanvasHostOptions,
      'presentation' | 'defaultEditorWidth'
    > & {
      readonly previewFolder: ComfyUserFolder;
      readonly settingsRoute?: SettingsWorkspaceRoute;
      /** Receive desktop session failures apart from the canvas's own. */
      readonly reportSession: (error: unknown, operation: DesktopSessionFailedOperation) => void;
      /** Receive the console's failures, which are no failure of the canvas. */
      readonly reportConsole: (error: unknown) => void;
    },
    masonry: Omit<WorkflowMasonryHostLifecycleOptions, 'presentation' | 'getContainer'>,
    logger: Pick<Console, 'warn'>,
  ) {
    const view = options.document.defaultView;
    if (!view) throw new Error('The workflow workspace needs a browser window.');
    const previews = new ComfyWorkflowPreviewIndex(options.previewFolder, (error) =>
      logger.warn('Could not access workflow thumbnails.', error),
    );
    this.startPage = new WorkflowStartPage(
      options.document,
      new ComfyWorkflowLibrary(options.app),
      previews,
    );
    this.#thumbnails = new WorkflowThumbnails(
      savedPathOfGeneration(
        () => options.execution.sessions.read().open,
        (sessionId) =>
          savedWorkflowPath(options.execution.workflowDocuments.readHostWorkflow(sessionId)),
      ),
      (path, file) => {
        void previews.remember(path, file);
      },
    );
    this.changeTracker = new ComfyWorkflowChangeTracker(options.app, view, (error) =>
      logger.warn('SugarCubes cannot follow the changes of this ComfyUI workflow.', error),
    );
    this.#presentation = new ComfyWorkflowViewPreferences(
      options.execution.sessions,
      () => options.document.defaultView?.localStorage ?? null,
      () => {
        const app = isRecord(options.app) ? options.app : {};
        const methods = new ComfySettingMethods(comfySettingsRecord(app));
        const read = methods.read;
        const value: unknown = read ? read(OUTPUT_CANVAS_VISIBLE_SETTING, true) : true;
        return typeof value === 'boolean' ? value : true;
      },
      {
        savedPath: (sessionId) =>
          savedWorkflowPath(options.execution.workflowDocuments.readHostWorkflow(sessionId)),
        opensInMasonry: (sessionId) =>
          workflowOpensInMasonry(options.execution.workflowDocuments.readStoredWorkflow(sessionId)),
        recordView: (view) => this.changeTracker.recordView(view),
      },
      logger,
    );
    this.canvas = new ComfyCanvasHost({
      ...options,
      presentation: this.#presentation,
      defaultEditorWidth: WORKFLOW_MASONRY_DEFAULT_EDITOR_WIDTH,
    });
    this.masonry = new WorkflowMasonryHostLifecycle({
      ...masonry,
      presentation: this.#presentation,
      getContainer: () => this.canvas.content,
    });
    this.console = new WorkspaceConsole({
      document: options.document,
      app: options.app,
      getHost: () => this.canvas.content,
      reserve: (height) => this.canvas.reserveBottom(height),
      report: options.reportConsole,
    });
    const window = options.document.defaultView;
    this.#desktop = window
      ? new ComfyDesktopSessionHost(window, {
          app: options.app,
          execution: options.execution,
          canvas: this.canvas.sessionSnapshots,
          presentation: this.#presentation,
          ...(options.route ? { route: options.route } : {}),
          report: options.reportSession,
          ...(options.settingsRoute ? { settingsRoute: options.settingsRoute } : {}),
          hostTakesScroll: () =>
            options.host.read()?.declares(HOST_CAPABILITIES.checkpointScroll) === true,
        })
      : null;
  }

  /** Bind a prompt to the workflow that owns its rendered field. */
  readonly promptHeight = (field: string) => this.#presentation.promptHeight(field);

  /** Register view restoration before consumers react to workflow activation. */
  setup(): void {
    try {
      this.#desktop?.setup();
    } catch (error: unknown) {
      this.options.reportSession(error, 'protocol');
    }
    const execution = this.options.execution;
    const stopGeneration = execution.subscribeGeneration((event) =>
      this.#thumbnails.receive(event),
    );
    const stopSessions = execution.sessions.subscribe((snapshot) => {
      if (!snapshot.loading) this.#thumbnails.refresh(snapshot.open);
    });
    this.#stopThumbnails = () => {
      stopGeneration();
      stopSessions();
    };
    this.#presentation.setup();
    this.canvas.setup();
    this.masonry.setup();
    this.console.setup();
    this.options.document.defaultView?.addEventListener('pagehide', this.#pagehide);
  }

  /** Commit and project a graph built in its newly opened workflow. */
  documentBuilt(): void {
    this.options.execution.commitLoadedWorkflowState();
    this.#presentation.documentBuilt();
  }

  /** Release lightweight session state alongside the presentation surfaces at window teardown. */
  readonly #pagehide = (): void => {
    this.options.document.defaultView?.removeEventListener('pagehide', this.#pagehide);
    this.#stopThumbnails?.();
    this.startPage.dispose();
    this.#desktop?.dispose();
    this.#presentation.dispose();
    this.canvas.dispose();
    this.masonry.dispose();
    this.console.dispose();
  };
}
