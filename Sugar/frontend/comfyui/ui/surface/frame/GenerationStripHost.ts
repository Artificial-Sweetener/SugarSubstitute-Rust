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
/** Bind one generation-strip lifetime to the public Comfy controls and frame mount. */
import { comfyExtensionManagerValue } from '../../core/ComfyExtensionManager.js';
import { ComfyGenerationAdapter } from './ComfyGenerationAdapter.js';
import { GenerationStripView } from './GenerationStripView.js';
import { generationStripCss } from './GenerationStripStyles.js';
import { ComfyGenerationQueueSurface } from './ComfyGenerationQueueSurface.js';
import { GenerationQueueDock } from './GenerationQueueDock.js';
import { GenerationQueueRowMenu, type QueueJobSeed } from './GenerationQueueRowMenu.js';
import { GenerationQueueController } from './queue/GenerationQueueController.js';
import type { ComfyQueueApi } from './queue/ComfyQueueJobSource.js';
import { ComfyQueueActions } from './queue/ComfyQueueActions.js';
import type { WorkflowProgressStore } from '../../execution/application/WorkflowProgressStore.js';
import { ToastService } from '../../core/ToastService.js';
import type { HostToast } from '../../core/ComfyAdapter.js';
import type { WorkflowTabDropTarget } from './WorkflowTabGhost.js';
import { isRecord } from '../../types/common.js';
import { applyOwnedTheme } from '../appearance/ThemeService.js';

/** Coordinate stable strip presentation without absorbing host execution or styling policy. */
export class GenerationStripHost {
  readonly #adapter: ComfyGenerationAdapter;
  readonly #view: GenerationStripView;
  readonly #style: HTMLStyleElement;
  readonly #stop: () => void;
  readonly #queue: ComfyGenerationQueueSurface;
  readonly #dock: GenerationQueueDock;
  readonly #rowMenu: GenerationQueueRowMenu;
  readonly #queueView: GenerationQueueController | null;

  /** Mount source-matched generation controls only for the enabled Substitute frame. */
  constructor(
    document: Document,
    private readonly frame: HTMLElement,
    app: unknown,
    report: (error: unknown) => void,
    diagnose: (error: unknown) => void,
    jobSeedAdoption: () => (seeds: readonly QueueJobSeed[]) => number | null,
    confirm: (title: string, message: string, agree: string) => Promise<boolean>,
    tabBar: WorkflowTabDropTarget,
    progress: Pick<WorkflowProgressStore, 'readActive' | 'subscribe'>,
    activeWorkflowShown: () => boolean,
    stopSending: () => Promise<void>,
  ) {
    const api = isRecord(app) && isComfyQueueApi(app.api) ? app.api : null;
    const actions = new ComfyQueueActions(
      api,
      app,
      () => this.#queueView?.refresh(),
      (then) => this.#dock.leave(then),
      stopSending,
    );
    this.#adapter = new ComfyGenerationAdapter(document, app, actions);
    this.#style = document.createElement('style');
    this.#style.textContent = generationStripCss;
    document.head.append(this.#style);
    this.#view = new GenerationStripView(document, {
      setBatch: (value) => {
        this.#adapter.setBatch(value);
        this.#refresh();
      },
      setMode: (mode) => {
        this.#adapter.setMode(mode);
        this.#refresh();
      },
      generate: () => this.#adapter.generate(),
      cancel: () => this.#adapter.cancel(),
      skip: () => this.#adapter.skip(),
      report,
    });
    this.#view.element.setAttribute('data-sc-style-theme-root', '');
    frame.setAttribute('data-generation-strip', '');
    frame.append(this.#view.element);
    this.#queue = new ComfyGenerationQueueSurface(document, frame, this.#view.queueSlot);
    this.#dock = new GenerationQueueDock(document, app, report);
    const toasts = new ToastService({
      getToast: (): HostToast | null => {
        const manager = comfyExtensionManagerValue(app);
        const toast = isRecord(manager) ? manager.toast : null;
        const add = isRecord(toast) ? toast.add : null;
        return typeof add === 'function'
          ? { add: (message) => void Reflect.apply(add, toast, [message]) }
          : null;
      },
    });
    this.#rowMenu = new GenerationQueueRowMenu({
      document,
      app,
      seedAdoption: jobSeedAdoption,
      notify: (severity, title, message) => toasts.push(severity, title, message),
      report,
    });
    // Without ComfyUI's API client there is nothing to list, and ComfyUI's own queue stays.
    this.#queueView = api
      ? new GenerationQueueController({
          document,
          app,
          api,
          actions,
          progress,
          activeWorkflowShown,
          useSeeds: (jobId) => this.#rowMenu.useSeeds(jobId),
          showPending: (count) => this.#queue.setPending(count),
          confirm,
          tabBar,
          notify: (severity, title, message) => toasts.push(severity, title, message),
          diagnose,
        })
      : null;
    this.#stop = this.#adapter.subscribe(() => this.#refresh());
    this.#refresh();
  }

  /** Restore native visibility and release all execution-surface and settings subscriptions. */
  dispose(): void {
    this.#queue.dispose();
    this.#dock.dispose();
    this.#rowMenu.dispose();
    this.#queueView?.dispose();
    this.#stop();
    this.#adapter.dispose();
    this.#view.dispose();
    this.#style.remove();
    this.frame.removeAttribute('data-generation-strip');
  }

  /** Expose the retained generation surface to the frame's placement owner. */
  get element(): HTMLElement {
    return this.#view.element;
  }

  /** Retain the queue's native ownership while its visual slot moves between frame and toolbar. */
  refreshPlacement(): void {
    this.#queue.refreshPosition();
  }

  /** Project the frame's accepted theme onto its retained native queue surface. */
  setPalette(dark: boolean): void {
    applyOwnedTheme(this.#view.element, dark);
    this.#queue.setPalette(dark);
    this.#queueView?.setPalette(dark);
  }

  /** Project validated host state onto the existing presentation controls. */
  #refresh(): void {
    this.#view.update(this.#adapter.read());
  }
}

/** Recognize the part of ComfyUI's API client the generation queue reads through. */
function isComfyQueueApi(value: unknown): value is ComfyQueueApi {
  return (
    isRecord(value) &&
    typeof value.fetchApi === 'function' &&
    typeof value.addEventListener === 'function' &&
    typeof value.removeEventListener === 'function'
  );
}
