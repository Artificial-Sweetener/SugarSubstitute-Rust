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
/** Own reversible model-picker mounts independently of theme and layout preferences. */
import { COMFY_NODE_CARD } from '../core/ComfyNodeCardLandmarks.js';
import type { ContextMenuEntry } from '../menus/ContextMenu.js';
import { HostSurfaceObserver } from '../core/HostSurfaceObserver.js';
import {
  createComfyRendererModeChangeSource,
  resolveComfyRendererMode,
} from '../core/ComfyRendererMode.js';
import { ModelPickerGalleries, type ModelGallerySurface } from './ModelPickerGalleries.js';
import { registerModelPickerPreference } from './ModelPickerPreference.js';
import { ModelPickerAppearance } from './ModelPickerAppearance.js';
import { readComfyModelFields } from './ComfyModelFieldAdapter.js';
import { ComfyNodeVNodeIndex } from '../surface/ComfyVueTree.js';
import type { ComfyModelFieldBinding } from './ComfyModelFieldAdapter.js';
import { ModelCatalogClient } from './ModelCatalogClient.js';
import { sameModelFiles } from './ModelCatalog.js';
import type { ModelCatalogItem, ModelCatalogSnapshot } from './ModelCatalog.js';
import { modelPickerChoices } from './ModelPickerChoices.js';
import { mountModelPicker } from './vue/ModelPickerVueRuntime.js';
import type { MountedModelPicker } from './vue/ModelPickerVueRuntime.js';
import type { ModelPickerRectangle } from './ModelPickerPlacement.js';
import type { ModelGalleryEvents } from './vue/ModelGalleryVueRuntime.js';
import type { ModelPickerFeedback } from './ModelPickerActions.js';
import type { ModelUpdatePort } from './ModelUpdates.js';
import type { ModelDetectorPort } from './ModelDetectors.js';
import type { ModelOutputThumbnails } from './ModelOutputThumbnails.js';
import { ModelPickerSessions } from './ModelPickerSessions.js';
import { ModelEmptyPickerDiscovery } from './ModelEmptyPickerDiscovery.js';
import type { EmptyPickerDiscoveryOptions } from './ModelEmptyPickerDiscovery.js';
import { ModelPageActivity } from './ModelPageActivity.js';
import type { ModelContextContribution } from './ModelContextProjection.js';
import type { ModelCompatibilityContext } from './ModelCompatibility.js';
import { comfyModelCompatibilityContext } from './ComfyModelCompatibilityContext.js';
import { mountedModelContextContributions } from './ModelMountedContextContributions.js';
import { resolveCubeInstalledModel } from './CubeInstalledModelResolution.js';
import { registerNativeFieldEnhancement } from '../surface/NativeFieldPresentation.js';

export interface ModelPickerHostOptions {
  readonly app: unknown;
  readonly document: Document;
  readonly catalog: ModelCatalogClient;
  readonly feedback: ModelPickerFeedback;
  readonly updates: ModelUpdatePort;
  readonly detectors: ModelDetectorPort;
  readonly outputs: ModelOutputThumbnails;
  readonly discovery?: Omit<
    EmptyPickerDiscoveryOptions,
    'document' | 'snapshot' | 'reportError' | 'compatibility' | 'sessions'
  >;
  reportError(error: unknown): void;
}

interface FieldMount {
  readonly binding: ComfyModelFieldBinding;
  readonly inputName: string;
  readonly root: HTMLElement;
  readonly anchor: HTMLElement;
  readonly container: HTMLElement;
  readonly kind: string;
  readonly picker: MountedModelPicker;
  releaseDiscovery: () => void;
  discoveryChoices: readonly string[];
  scanning: boolean;
  readonly releasePresentation: () => void;
  readonly releaseChoices: () => void;
}

/** Follow node and renderer lifetimes while keeping Comfy authoritative for field values. */
export class ModelPickerHost {
  readonly #options: ModelPickerHostOptions;
  readonly #sessions: ModelPickerSessions;
  readonly #galleries: ModelPickerGalleries;
  readonly #discovery: ModelEmptyPickerDiscovery | null;
  readonly #page: ModelPageActivity | null;
  readonly #appearance: ModelPickerAppearance;
  #observer: HostSurfaceObserver | null = null;
  readonly #popups = new Set<HTMLElement>();
  readonly #mounts = new Map<HTMLElement, FieldMount>();
  readonly #published = new WeakMap<FieldMount, readonly ModelCatalogItem[]>();
  readonly #dirty = new Set<HTMLElement>();
  #snapshot: ModelCatalogSnapshot | null = null;
  #enabled = false;
  #active = false;
  #setup = false;
  #disposed = false;
  #frame: number | null = null;
  #poll: number | null = null;
  #loadFailures = 0;
  #unsubscribe: (() => void) | null = null;
  #unsubscribeCatalog: (() => void) | null = null;
  #generation = 0;
  #resolutionPasses = 0;

  /** Prepare discovery without mounting until the host preference enables it. */
  constructor(options: ModelPickerHostOptions) {
    this.#options = options;
    this.#sessions = new ModelPickerSessions(options.document, () => this.#held(), options.app);
    this.#page = options.document.defaultView
      ? new ModelPageActivity(
          options.document.defaultView,
          () => this.#reconcile(),
          () => this.dispose(),
        )
      : null;
    this.#discovery = options.discovery
      ? new ModelEmptyPickerDiscovery({
          ...options.discovery,
          document: options.document,
          snapshot: () => this.#held(),
          sessions: this.#sessions,
          compatibility: (binding, snapshot) =>
            comfyModelCompatibilityContext(options.app, binding, snapshot),
          reportError: options.reportError,
        })
      : null;
    this.#appearance = new ModelPickerAppearance(options.document, options.app);
    this.#galleries = new ModelPickerGalleries(options, this.#appearance);
  }

  /** Register the independent Nodes 2.0 preference and owned lifecycle subscriptions. */
  setup(): void {
    if (this.#setup || this.#disposed) return;
    this.#setup = true;
    this.#observer = new HostSurfaceObserver(
      this.#options.document.body,
      `${COMFY_NODE_CARD},.sc-model-popup`,
      (changes) => {
        if (!this.#active) return;
        for (const { element, kind } of changes) {
          if (element.matches('.sc-model-popup')) {
            if (kind === 'removed') {
              this.#appearance.release(element);
              this.#popups.delete(element);
            } else {
              this.#popups.add(element);
              this.#appearance.track(element);
            }
          } else if (!element.closest('.sc-model-mount,[data-sc-floating-surface]'))
            this.#dirty.add(element);
        }
        if (this.#dirty.size) this.#schedule();
      },
      {
        content: true,
        textContent: false,
        attributes: ['aria-expanded'],
        exclude: '.sc-model-mount,[data-sc-floating-surface]',
      },
    );
    this.#options.document.addEventListener('focusout', this.#nativeFocusOut);
    this.#unsubscribe = createComfyRendererModeChangeSource(this.#options.app).subscribe(() =>
      this.#reconcile(),
    );
    this.#page?.start();
    registerModelPickerPreference(this.#options.app, (enabled) => this.setEnabled(enabled));
  }

  /** Suspend enhancement without changing any workflow widget value. */
  setEnabled(enabled: boolean): void {
    this.#enabled = enabled;
    this.#reconcile();
  }

  /** Contribute mounted field actions without rediscovering models or duplicating commands. */
  contextContributions(root: HTMLElement): readonly ModelContextContribution[] {
    return mountedModelContextContributions(
      this.#mounts.values(),
      root,
      this.#options.app,
      this.#held(),
      () => this.#resolveCubeFields(),
    );
  }

  /** Present a live wall in a prompt completion popup. */
  mountGallery(events: ModelGalleryEvents): ModelGallerySurface {
    return this.#galleries.mountGallery(events);
  }

  /** Open the independent installed-model chooser. */
  chooseModel(
    kind: string,
    label: string,
    anchor: ModelPickerRectangle,
    compatibility?: () => ModelCompatibilityContext | null,
  ): Promise<ModelCatalogItem | null> {
    return this.#galleries.chooseModel(kind, label, anchor, compatibility);
  }

  /** Present the same catalog actions on a prompt's installed LoRA. */
  modelMenu(item: ModelCatalogItem): readonly ContextMenuEntry[] {
    return this.#galleries.modelMenu(item);
  }

  /**
   * The catalog as its owner holds it now. Field pickers are published to only while this host
   * is active; menus, dialogs and choosers it opens at any other time still read the current
   * catalog, not the last one this host was published.
   */
  #held(): ModelCatalogSnapshot | null {
    return this.#options.catalog.current() ?? this.#snapshot;
  }

  /** Release mounted Vue apps, pending discovery, and temporary native-control annotations. */
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#galleries.dispose();
    this.#page?.dispose();
    this.#deactivate();
    this.#observer?.disconnect();
    this.#appearance.dispose();
    this.#unsubscribe?.();
    this.#options.document.removeEventListener('focusout', this.#nativeFocusOut);
  }

  /** Activate only under the supported renderer, keeping preference across renderer switches. */
  #reconcile(): void {
    if (this.#disposed) return;
    const active =
      this.#enabled &&
      (this.#page?.active ?? true) &&
      resolveComfyRendererMode(this.#options.app, null, this.#options.document) === 'vue';
    if (!active) {
      this.#deactivate();
      return;
    }
    if (this.#active) {
      this.#queue(this.#options.document.body);
      this.#schedule();
      return;
    }
    this.#active = true;
    this.#generation += 1;
    this.#appearance.activate();
    void this.#load(false);
  }

  /** Retain usable controls while retrying unavailable background catalog requests. */
  async #load(refresh: boolean): Promise<void> {
    const generation = this.#generation;
    try {
      const snapshot = await this.#options.catalog.load(refresh);
      if (!this.#active || this.#disposed || generation !== this.#generation) return;
      this.#loadFailures = 0;
      this.#snapshot = snapshot;
      for (const mount of this.#mounts.values()) this.#publishChoices(mount, snapshot);
      this.#queue(this.#options.document.body);
      this.#schedule();
      if (!this.#unsubscribeCatalog)
        this.#unsubscribeCatalog = this.#options.catalog.watch((next) => {
          const previous = this.#snapshot;
          this.#snapshot = next;
          for (const mount of this.#mounts.values()) this.#publishChoices(mount, next);
          // Which widgets are model fields, and what they offer, follows the model files. New
          // names, words and pictures for the same files reach the mounted pickers above and
          // change nothing about the nodes, so the nodes are not read again.
          if (previous && sameModelFiles(previous, next)) return;
          this.#queue(this.#options.document.body);
          this.#schedule();
        }, this.#options.reportError);
      if (snapshot.scanning) this.#reloadAfter(500);
    } catch (error: unknown) {
      if (!this.#active || this.#disposed || generation !== this.#generation) return;
      if (this.#loadFailures === 0) this.#options.reportError(error);
      this.#loadFailures += 1;
      this.#reloadAfter(Math.min(30_000, 1_000 * 2 ** Math.min(this.#loadFailures - 1, 5)));
    }
  }

  /** Schedule one lifecycle-owned retry without discarding a previous successful presentation. */
  #reloadAfter(delay: number): void {
    if (this.#poll !== null) this.#options.document.defaultView?.clearTimeout(this.#poll);
    this.#poll =
      this.#options.document.defaultView?.setTimeout(() => {
        this.#poll = null;
        void this.#load(true);
      }, delay) ?? null;
  }

  /** Discover only affected native cards and newly attached projected-card mounts. */
  #queue(element: HTMLElement): void {
    const root = element.closest<HTMLElement>(COMFY_NODE_CARD);
    if (root) this.#dirty.add(root);
    for (const card of element.querySelectorAll<HTMLElement>(COMFY_NODE_CARD))
      this.#dirty.add(card);
    if (element.matches(COMFY_NODE_CARD)) this.#dirty.add(element);
  }

  /** Coalesce DOM discovery, preserving existing mounts and releasing removed controls. */
  #schedule(): void {
    if (this.#frame !== null || !this.#active || !this.#snapshot) return;
    this.#frame =
      this.#options.document.defaultView?.requestAnimationFrame(() => {
        this.#frame = null;
        if (!this.#active || !this.#snapshot) return;
        try {
          if (this.#resolutionPasses > 0)
            for (const mount of [...this.#mounts.values()].sort(
              (left, right) => Number(left.kind === 'loras') - Number(right.kind === 'loras'),
            ))
              resolveCubeInstalledModel(this.#options.app, mount.binding, this.#snapshot);
          this.#discovery?.reconcile();
          this.#sessions.reconcile();
          for (const [anchor, mount] of this.#mounts)
            if (!anchor.isConnected || !mount.root.isConnected) this.#release(anchor);
          const nodes = new ComfyNodeVNodeIndex();
          for (const root of this.#dirty) {
            if (!root.isConnected) continue;
            const bindings = readComfyModelFields(root, this.#snapshot, nodes);
            const live = new Set(bindings.map((binding) => binding.anchor));
            for (const [anchor, mount] of this.#mounts)
              if (mount.root === root && !live.has(anchor)) this.#release(anchor);
            for (const binding of bindings) {
              const current = this.#mounts.get(binding.anchor);
              if (current?.kind === binding.kind && current.binding.identity === binding.identity) {
                this.#publishChoices(current, this.#snapshot);
                continue;
              }
              if (!binding.enhancementReady()) continue;
              if (current) this.#release(binding.anchor);
              resolveCubeInstalledModel(this.#options.app, binding, this.#snapshot);
              const container = this.#options.document.createElement('div');
              container.className = 'sc-model-mount';
              const releasePresentation = registerNativeFieldEnhancement(binding.anchor, container);
              this.#appearance.track(container);
              binding.anchor.after(container);
              const choices = modelPickerChoices(
                this.#snapshot.items,
                binding.kind,
                binding.options,
                binding.optionLabel,
              );
              const picker = mountModelPicker(
                container,
                binding,
                choices,
                this.#options.catalog,
                this.#options.feedback,
                this.#options.updates,
                this.#options.detectors,
                this.#options.outputs,
                () =>
                  this.#snapshot
                    ? comfyModelCompatibilityContext(this.#options.app, binding, this.#snapshot)
                    : null,
                this.#sessions.get(root, binding),
                this.#options.reportError,
              );
              const selected = binding.readValue();
              const releaseDiscovery =
                this.#discovery?.bind(root, binding, (action) => picker.updateDiscovery(action)) ??
                (() => undefined);
              void this.#options.catalog
                .prioritize([
                  ...choices.filter((item) => item.value === selected),
                  ...choices.filter((item) => item.value !== selected),
                ])
                .catch(this.#options.reportError);
              this.#mounts.set(binding.anchor, {
                binding,
                inputName: binding.inputName ?? binding.label,
                root,
                anchor: binding.anchor,
                container,
                kind: binding.kind,
                picker,
                releaseDiscovery,
                discoveryChoices: binding.options,
                scanning: this.#snapshot.scanning,
                releasePresentation,
                releaseChoices: binding.subscribe(() => {
                  const mount = this.#mounts.get(binding.anchor);
                  if (mount && this.#snapshot) this.#publishChoices(mount, this.#snapshot);
                }),
              });
              const mount = this.#mounts.get(binding.anchor);
              if (mount) this.#publishChoices(mount, this.#snapshot);
            }
          }
          this.#dirty.clear();
          if (this.#resolutionPasses > 0) {
            this.#resolutionPasses -= 1;
            this.#queue(this.#options.document.body);
            this.#schedule();
          }
        } catch (error: unknown) {
          this.#options.reportError(error);
          this.#deactivate();
        }
      }) ?? null;
  }

  /** Apply one shared resolution to still-live mounts without publishing stale asynchronous choices. */
  #publishChoices(mount: FieldMount, snapshot: ModelCatalogSnapshot): void {
    const options = mount.binding.options;
    if (
      this.#discovery &&
      (mount.scanning !== snapshot.scanning ||
        mount.discoveryChoices.length !== options.length ||
        mount.discoveryChoices.some((value, index) => value !== options[index]))
    ) {
      mount.releaseDiscovery();
      mount.scanning = snapshot.scanning;
      mount.discoveryChoices = options;
      mount.releaseDiscovery = this.#discovery.bind(mount.root, mount.binding, (action) =>
        mount.picker.updateDiscovery(action),
      );
    }
    if (mount.kind !== 'ultralytics') {
      const choices = modelPickerChoices(
        snapshot.items,
        mount.kind,
        options,
        mount.binding.optionLabel,
      );
      // A publication that changed none of this field's models leaves the field as it is.
      const shown = this.#published.get(mount);
      if (shown?.length === choices.length && shown.every((item, index) => item === choices[index]))
        return;
      this.#published.set(mount, choices);
      mount.picker.update(choices);
      return;
    }
    void this.#options.detectors
      .resolve(options, snapshot.revision)
      .then((items) => {
        if (
          this.#active &&
          this.#snapshot?.revision === snapshot.revision &&
          this.#mounts.get(mount.anchor) === mount
        )
          mount.picker.update(items);
      })
      .catch(this.#options.reportError);
  }

  /** Resolve checkpoint fields before addons, letting native Vue callbacks settle between passes. */
  #resolveCubeFields(): void {
    this.#resolutionPasses = 2;
    this.#queue(this.#options.document.body);
    this.#schedule();
  }

  /** Reveal native controls and release their presentation lifetime. */
  #release(anchor: HTMLElement): void {
    const mount = this.#mounts.get(anchor);
    if (!mount) return;
    mount.releaseDiscovery();
    mount.releaseChoices();
    mount.picker.dispose();
    this.#appearance.release(mount.container);
    mount.container.remove();
    mount.releasePresentation();
    this.#mounts.delete(anchor);
  }

  /** Cancel owned work and reveal current native host state on disable or renderer change. */
  #deactivate(): void {
    this.#discovery?.close();
    this.#sessions.clear();
    this.#generation += 1;
    this.#active = false;
    this.#unsubscribeCatalog?.();
    this.#unsubscribeCatalog = null;
    for (const anchor of this.#mounts.keys()) this.#release(anchor);
    this.#dirty.clear();
    this.#appearance.deactivate();
    for (const popup of this.#popups) this.#appearance.release(popup);
    this.#popups.clear();
    if (this.#frame !== null) this.#options.document.defaultView?.cancelAnimationFrame(this.#frame);
    if (this.#poll !== null) this.#options.document.defaultView?.clearTimeout(this.#poll);
    this.#frame = null;
    this.#poll = null;
    this.#loadFailures = 0;
  }

  /** Defer discovery until focus has settled outside the native control. */
  readonly #nativeFocusOut = (event: FocusEvent): void => {
    if (!this.#active || !(event.target instanceof HTMLElement)) return;
    this.#queue(event.target);
    this.#schedule();
  };
}
