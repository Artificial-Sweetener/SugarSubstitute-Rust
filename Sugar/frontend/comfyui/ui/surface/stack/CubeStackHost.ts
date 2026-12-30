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
/** Bind one Vue rail to masonry, accepted appearance, persisted preferences and graph use cases. */
import { readOwnedVisualStyle, subscribeVisualStyle } from '../appearance/VisualStyleBoundary.js';
import { readPluginMode, subscribePluginMode } from '../../core/PluginMode.js';
import type { CubeChainService } from '../../cube/chain/CubeChainService.js';
import type { UnknownRecord } from '../../types/common.js';
import type { CubeIdentitySource } from '../../cube/CubeIdentityPresentation.js';
import type { WorkflowMasonrySection } from '../masonry/WorkflowMasonryProjection.js';
import type { AppearanceSource } from '../appearance/AppearanceState.js';
import { applyOwnedTheme } from '../appearance/ThemeService.js';
import { cubeStackExpandedReservedWidth, cubeStackReservedWidth } from './CubeStackMetrics.js';
import { readMasonryPacked, subscribeMasonryPacking } from '../masonry/MasonryPacking.js';
import { CubeStackPreferences } from './CubeStackPreferences.js';
import type { ContextMenuEntry } from '../../menus/ContextMenu.js';
import { projectCubeStackRows } from './CubeStackProjection.js';
import { ensureCubeStackStyles } from './CubeStackStyles.js';
import { mountCubeStackView } from './vue/CubeStackVueRuntime.js';
import { CubeStackScrollSelection } from './CubeStackScrollSelection.js';
import { CubeStackDrawerMotion } from './CubeStackDrawerMotion.js';
import { CubeStackMaterialMotion } from './CubeStackMaterialMotion.js';
import { CubeStackWheelRouting } from './CubeStackWheelRouting.js';
import type { InsetMotion } from '../appearance/TransformMotion.js';
import type {
  CubeStackViewActions,
  CubeStackViewState,
  MountedCubeStackView,
} from './CubeStackView.js';

type StackChain = Pick<CubeChainService, 'available' | 'subscribe' | 'order' | 'move' | 'reorder'>;

/** Address only already mounted masonry presentation through its explicit layout boundary. */
export interface CubeStackSurface {
  readonly element: HTMLElement;
  readonly sections: readonly WorkflowMasonrySection[];
  previewCubeOrder(order: readonly string[] | null): void;
  setCubeOrder(order: readonly string[]): void;
  setStackWidth(width: number, motion: InsetMotion, expanded?: boolean): void;
  scrollToSection(id: string): void;
}

/** Expose the existing rail preference authority to alternative frame controls. */
export interface CubeStackFrameControls {
  readonly available: boolean;
  readonly action: 'add' | 'expand' | 'collapse';
  activate(): Promise<void>;
  menu(): readonly ContextMenuEntry[];
  subscribe(listener: () => void): () => void;
}

/** Keep host actions and external collaboration explicit without giving the rail mutation ownership. */
export interface CubeStackHostOptions {
  readonly frame?: { readonly enabled: boolean; subscribe(listener: () => void): () => void };
  readonly document: Document;
  readonly app: unknown;
  readonly appearance: AppearanceSource;
  getChain(): StackChain | null;
  resolveSource(metadata: UnknownRecord): CubeIdentitySource | null;
  refreshSurface(): Promise<void>;
  revealSearchResults(): void;
  openCart(): void;
  remove(instanceId: string): void;
  contextMenu(instanceId: string, event: MouseEvent): void;
  closeTransient(): void;
  /** Tell why a stack action the person asked for did not happen. */
  reportActionError(error: unknown): void;
  /** Report a failure of the rail's own presentation. */
  reportError(error: unknown): void;
}

/** Retain one presentation application for a mounted surface and release it before native teardown. */
export class CubeStackHost {
  readonly frameControls: CubeStackFrameControls;
  readonly #options: CubeStackHostOptions;
  readonly #preferences: CubeStackPreferences;
  readonly #actions: CubeStackViewActions;
  readonly #subscriptions: (() => void)[] = [];
  #view: CubeStackSurface | null = null;
  #element: HTMLElement | null = null;
  #mounted: MountedCubeStackView | null = null;
  #motion: CubeStackDrawerMotion | null = null;
  #material: CubeStackMaterialMotion | null = null;
  #wheel: CubeStackWheelRouting | null = null;
  #surfaceVisible = true;
  #chain: StackChain | null = null;
  #unsubscribeChain: (() => void) | null = null;
  #mutating = false;
  #selectedId: string | null = null;
  #scrollSelection: CubeStackScrollSelection | null = null;
  #started = false;
  #disposed = false;
  readonly #frameListeners = new Set<() => void>();
  #frameSignature = '';
  #reservedWidth = 0;

  /** Compose typed intent handlers while preference and graph services keep their own authority. */
  constructor(options: CubeStackHostOptions) {
    this.#options = options;
    this.#preferences = new CubeStackPreferences(options.app);
    const preferences = this.#preferences;
    const host = this;
    this.frameControls = {
      get available() {
        return host.#frameAvailable();
      },
      get action() {
        return host.#frameAction();
      },
      activate: async () => {
        if (!this.#frameAvailable()) return;
        if (this.#frameAction() === 'add') options.openCart();
        else await preferences.setCompact(!preferences.snapshot.compact);
      },
      menu: () => this.presentationMenu(),
      subscribe: (listener) => {
        this.#frameListeners.add(listener);
        return () => this.#frameListeners.delete(listener);
      },
    };
    this.#actions = {
      navigate: (id) => this.#navigate(id),
      previewOrder: (order) =>
        this.#view?.previewCubeOrder(order?.map((id) => `cube:${id}`) ?? null),
      reorder: (_id, order) => this.#mutate((chain) => chain.reorder(order)),
      move: (id, delta) => this.#mutate((chain) => chain.move(id, delta)),
      openCart: options.openCart,
      setCompact: (compact) =>
        void this.#preferences.setCompact(compact).catch(options.reportError),
      hide: () => void this.#preferences.setVisible(false).catch(options.reportError),
      remove: options.remove,
      contextMenu: options.contextMenu,
      reportActionError: options.reportActionError,
    };
  }

  /** Restore persisted preferences and subscribe only to the authoritative presentation owners. */
  setup(): void {
    if (this.#started || this.#disposed) return;
    this.#preferences.setup();
    this.#preferences.setPluginMode(readPluginMode(this.#options.document));
    this.#started = true;
    ensureCubeStackStyles(this.#options.document);
    this.#subscriptions.push(
      this.#preferences.subscribe(() => this.#reconcile()),
      this.#options.appearance.subscribeAppearance(() => this.#reconcile()),
      subscribeVisualStyle(this.#options.document, () => this.#reconcile()),
      subscribePluginMode(this.#options.document, () =>
        this.#preferences.setPluginMode(readPluginMode(this.#options.document)),
      ),
      subscribeMasonryPacking(this.#options.document, () => this.#reconcile()),
    );
    if (this.#options.frame)
      this.#subscriptions.push(this.#options.frame.subscribe(() => this.#reconcile(false)));
  }

  /** Expose rail preference intents to the frame without creating another persistence owner. */
  presentationMenu(): readonly ContextMenuEntry[] {
    const { visible, compact } = this.#preferences.snapshot;
    return [
      {
        label: 'Show Cube stack',
        checked: visible,
        selection: 'multiple',
        select: () => {
          void this.#preferences.setVisible(!visible).catch(this.#options.reportError);
        },
      },
      {
        label: 'Compact Cube stack',
        checked: compact,
        selection: 'multiple',
        select: () => {
          void this.#preferences.setCompact(!compact).catch(this.#options.reportError);
        },
      },
    ];
  }

  /** Attach to already projected sections without triggering graph candidate discovery. */
  ready(view: CubeStackSurface, preparing = false): void {
    if (this.#disposed) return;
    const restoring = this.#view !== view && !preparing;
    if (this.#view !== view) {
      this.release();
      this.#view = view;
      this.#surfaceVisible = !preparing;
      this.#scrollSelection = new CubeStackScrollSelection(view.element, (id) => {
        this.#selectedId = id;
        this.#mounted?.update(this.#state());
      });
    }
    this.#reconcile(!restoring);
  }

  /** Start the rail on the owning masonry transition and retain it through reverse travel. */
  async transition(entering: boolean): Promise<void> {
    this.#surfaceVisible = entering;
    this.#publishFrame();
    await this.#present(entering && this.#stackVisible());
  }

  /** Refresh literal row presentation after an identified card or canonical permission change. */
  valuesChanged(): void {
    this.#reconcile();
  }

  /** Release preview, reserved width, Vue controls and graph subscriptions with the current surface. */
  release(): void {
    this.#options.closeTransient();
    this.#unmount();
    this.#unsubscribeChain?.();
    this.#unsubscribeChain = null;
    this.#chain = null;
    this.#view = null;
    this.#selectedId = null;
    this.#scrollSelection?.dispose();
    this.#scrollSelection = null;
    this.#publishFrame();
  }

  /** Restore every retained subscription before extension or document teardown. */
  dispose(): void {
    if (this.#disposed) return;
    this.release();
    this.#disposed = true;
    for (const unsubscribe of this.#subscriptions.splice(0)) unsubscribe();
    this.#preferences.dispose();
    this.#frameListeners.clear();
  }

  /** Match one rail lifetime to the current mounted surface and accepted visibility preference. */
  #reconcile(animate = true): void {
    const view = this.#view;
    if (!this.#started || this.#disposed || !view) {
      this.#publishFrame();
      return;
    }
    const chain = this.#options.getChain();
    if (this.#chain !== chain) {
      this.#unsubscribeChain?.();
      this.#chain = chain;
      this.#unsubscribeChain = chain?.subscribe(() => this.#reconcile()) ?? null;
    }
    if (!this.#stackVisible()) {
      this.#view?.previewCubeOrder(null);
      this.#reserveWidth(0);
      if (!this.#motion?.canAnimate) this.#unmount();
      else {
        const element = this.#element;
        void this.#present(false)
          .then((completed) => {
            if (completed && this.#element === element && !this.#stackVisible()) this.#unmount();
          })
          .catch(this.#options.reportError);
      }
      this.#publishFrame();
      return;
    }
    const container = view.element.parentElement;
    if (!container) return;
    const state = this.#state();
    view.setCubeOrder(state.rows.map((row) => `cube:${row.id}`));
    if (!this.#element) {
      this.#element = this.#options.document.createElement('aside');
      this.#element.className = 'sc-cube-stack-host';
      container.append(this.#element);
      this.#material = new CubeStackMaterialMotion(container, this.#options.reportError);
      this.#wheel = new CubeStackWheelRouting(this.#element, view.element);
    }
    const appearance = this.#options.appearance.appearance;
    this.#element.dataset.appearance = state.appearance;
    this.#element.dataset.colorScheme = appearance.dark ? 'dark' : 'light';
    applyOwnedTheme(
      this.#element,
      appearance.style !== 'comfy' || this.#options.frame?.enabled ? appearance.dark : null,
    );
    if (this.#mounted) this.#mounted.update(state);
    else {
      this.#mounted = mountCubeStackView(this.#element, state, this.#actions);
      this.#motion = new CubeStackDrawerMotion(this.#element);
      this.#mounted.setInteractive(false);
    }
    const framed = this.#options.frame?.enabled === true;
    this.#reserveWidth(
      state.compact
        ? cubeStackReservedWidth(true, state.packed, framed)
        : cubeStackExpandedReservedWidth(state.packed, framed),
      !state.compact,
    );
    this.#material?.set(
      state.compact,
      cubeStackReservedWidth(state.compact, state.packed, true),
      animate,
    );
    if (this.#surfaceVisible) void this.#present(true, animate).catch(this.#options.reportError);
    this.#scrollSelection?.refresh(state.rows.map((row) => row.id));
    this.#publishFrame();
  }

  /** Offer the cart for empty masonry and compact controls for a presented stack. */
  #frameAvailable(): boolean {
    return (
      !this.#disposed &&
      this.#view !== null &&
      this.#surfaceVisible &&
      (!this.#hasCubes() || (this.#mounted !== null && this.#preferences.snapshot.visible))
    );
  }

  /** Use the mounted top-level projection as the sole cube-presence authority. */
  #hasCubes(): boolean {
    return this.#view?.sections.some((section) => section.cube !== null) === true;
  }

  /** Keep an empty workflow out of rail layout without changing persisted preferences. */
  #stackVisible(): boolean {
    return this.#preferences.snapshot.visible && this.#hasCubes();
  }

  /** Resolve the toolbar intent independently of whether graph mode currently disables it. */
  #frameAction(): CubeStackFrameControls['action'] {
    return !this.#hasCubes() ? 'add' : this.#preferences.snapshot.compact ? 'expand' : 'collapse';
  }

  /** Publish only changed availability or intent to frame affordances. */
  #publishFrame(): void {
    const signature = `${this.#frameAvailable()}:${this.#frameAction()}`;
    if (signature === this.#frameSignature) return;
    this.#frameSignature = signature;
    for (const listener of this.#frameListeners) listener();
  }

  /** Derive all row facts from the current masonry projection, which holds the stack order. */
  #state(): CubeStackViewState {
    return {
      rows: projectCubeStackRows(
        this.#view?.sections ?? [],
        this.#selectedId,
        this.#options.resolveSource,
        this.#chain?.available === true,
      ),
      compact: this.#preferences.snapshot.compact,
      packed: readMasonryPacked(this.#options.document),
      pending: this.#mutating,
      appearance:
        this.#options.appearance.appearance.style !== 'comfy'
          ? this.#options.appearance.appearance.style
          : this.#options.frame?.enabled
            ? readOwnedVisualStyle(this.#options.document)
            : 'comfy',
    };
  }

  /** Restore filtered sections through the search owner before scrolling to stable identity. */
  #navigate(instanceId: string): void {
    if (!this.#state().rows.some((row) => row.id === instanceId)) return;
    this.#options.revealSearchResults();
    this.#scrollSelection?.navigate(instanceId);
    this.#view?.scrollToSection(`cube:${instanceId}`);
    this.#reconcile();
  }

  /** Change the graph, then settle masonry before Vue clears its temporary drag permutation. */
  async #mutate(work: (chain: StackChain) => void): Promise<void> {
    const chain = this.#chain;
    if (!chain) throw new Error('The Cube stack is unavailable.');
    this.#mutating = true;
    try {
      work(chain);
      await this.#options.refreshSurface();
    } finally {
      this.#mutating = false;
      this.#reconcile();
    }
  }

  /** Suspend captured drag intent while motion owns geometry and re-enable only the latest entry. */
  async #present(visible: boolean, animate = true): Promise<boolean> {
    const motion = this.#motion;
    const mounted = this.#mounted;
    if (!motion || !mounted) return false;
    if (!animate) {
      motion.restore(visible);
      mounted.setInteractive(visible);
      return true;
    }
    if (visible && motion.settledVisible) {
      mounted.setInteractive(true);
      return true;
    }
    if (!motion.canAnimate) mounted.setInteractive(visible);
    else mounted.setInteractive(false);
    const completed = await motion.setVisible(visible);
    if (completed && motion === this.#motion && visible) mounted.setInteractive(true);
    return completed;
  }

  /** In Substitute, cards travel on the stack's density frame; showing and hiding follow the drawer. */
  #reserveWidth(width: number, expanded = false): void {
    const densityTravel =
      this.#options.frame?.enabled === true && this.#reservedWidth > 0 && width > 0;
    this.#reservedWidth = width;
    this.#view?.setStackWidth(width, densityTravel ? 'transform' : 'surface', expanded);
  }

  /** Remove owned presentation while retaining preferences for the next eligible masonry surface. */
  #unmount(): void {
    this.#material?.dispose();
    this.#material = null;
    this.#wheel?.dispose();
    this.#wheel = null;
    this.#motion?.dispose();
    this.#motion = null;
    this.#view?.previewCubeOrder(null);
    this.#reserveWidth(0);
    this.#mounted?.dispose();
    this.#mounted = null;
    this.#element?.remove();
    this.#element = null;
  }
}
