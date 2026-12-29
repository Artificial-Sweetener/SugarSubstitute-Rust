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
/** Mount Comfy's real Nodes 2.0 component as a Cube-face sub-card. */

import { comfyAdvancedShown } from './ComfyWidgetDisclosure.js';
import { mountedVueComponent, mountedVueProps } from './ComfyMountedComponent.js';
import { optionalNativeSubgraphFlag } from '../graph/ComfyNodeSubgraph.js';
import { comfyVueComponent } from '../core/ComfyVueComponents.js';
import type { ComfyRecordedChanges } from '../core/ComfyRecordedChanges.js';
import { comfyWidgetName, comfyNodeWidgets } from '../graph/ComfyNodeWidgets.js';
import { comfyNodeIdText } from '../graph/ComfyNodeIdentity.js';
import { mountedVueTree } from '../core/ComfyVueMount.js';
import {
  COMFY_NODE_ID_ATTRIBUTE,
  COMFY_WIDGET_GRID_ID_ATTRIBUTE,
  COMFY_WIDGET_GRID_ID_SELECTOR,
  COMFY_CARD_ACTIONS,
  COMFY_CARD_FIELDS,
  COMFY_NODE_CARD,
  comfyCardChinOf,
  comfyCardResizeHandles,
} from '../core/ComfyNodeCardLandmarks.js';
import {
  nativeGraphWidgets,
  nativePresentationAdditions,
  withNativePresentationWidgets,
} from './NativePresentationWidgets.js';
import { ComfyForwardedFieldLists } from './ComfyForwardedFieldLists.js';
import { scopeNativeVueMountContext } from './NativeVueMountContext.js';
import { isNativeWidgetPresented } from './NativeWidgetPresentation.js';
import { isRecord } from '../types/common.js';
import type { UnknownRecord } from '../types/common.js';
import type { ComfyNode } from '../types/graph.js';
import type { ComfyVueNodeRenderRuntime } from './ComfyRuntimeModuleLoader.js';
import { findVueComponent, findVueComponents, resolveVueComponentElement } from './ComfyVueTree.js';
import {
  createCubeFaceNodeData,
  cubeFaceNodeHasPresentedWidgets,
  cubeFaceNodeHasVisibleWidgets,
} from './CubeFaceNodePresentationPolicy.js';
import { CubePromptTextareaScope } from './CubePromptTextareaScope.js';
import { ComfyVueNodeHeaderAccessoryHost } from './ComfyVueNodeHeaderAccessoryHost.js';
import { NativeProjectedNodeCollapse } from './NativeProjectedNodeCollapse.js';
import { CardDisclosureMotion } from './motion/CardDisclosureMotion.js';
import { NativeCardContentDisclosure } from './NativeCardContentDisclosure.js';
import { NativeCardMenu } from './NativeCardMenu.js';
import { NativeProjectedAdvancedInputs } from './NativeProjectedAdvancedInputs.js';
import { NativeProjectedNodeScrollBoundary } from './NativeProjectedNodeScrollBoundary.js';
import { NativeProjectedNodeTitleBoundary } from './NativeProjectedNodeTitleBoundary.js';
import { NATIVE_NODE_CARD_DISPOSE_EVENT } from './NativeNodeCardRenderer.js';
import { projectNativeWidgetEdits } from './NativeProjectedWidgetEdits.js';
import { NativeStoredFieldEdits } from './NativeStoredFieldEdits.js';
import { subscribeNativeNodeCardRefresh } from './NativeNodeCardRefresh.js';
import type {
  NativeNodeCardMount,
  NativeNodeCardMountOptions,
  NativeNodeCardRenderer,
} from './NativeNodeCardRenderer.js';

export interface ComfyVueNodeCardRendererOptions {
  component: UnknownRecord;
  appContext: UnknownRecord;
  runtime: ComfyVueNodeRenderRuntime;
  openCubeMenu(cube: ComfyNode, event: MouseEvent): void;
  /** Tells the cards which edits the workflow's history already holds. */
  recordedChanges?: ComfyRecordedChanges;
}

/** Own native Vue mounts while leaving component rendering and widget UI to Comfy. */
export class ComfyVueNodeCardRenderer implements NativeNodeCardRenderer {
  readonly #component: UnknownRecord;
  readonly #appContext: UnknownRecord;
  readonly #runtime: ComfyVueNodeRenderRuntime;
  readonly #openCubeMenu: (cube: ComfyNode, event: MouseEvent) => void;
  readonly #recordedChanges: ComfyRecordedChanges | null;
  readonly #mounts = new Set<NativeNodeCardMount>();
  readonly #interactiveRoots = new WeakSet<HTMLElement>();

  /** Bind the installed Comfy component, application context, and renderer functions. */
  constructor(options: ComfyVueNodeCardRendererOptions) {
    this.#component = options.component;
    this.#appContext = options.appContext;
    this.#runtime = options.runtime;
    this.#openCubeMenu = (cube, event) => options.openCubeMenu(cube, event);
    this.#recordedChanges = options.recordedChanges ?? null;
  }

  /** Resynchronize native socket caches after presentation styles or borrowed controls settle. */
  requestSlotLayoutSync(): void {
    this.#runtime.requestSlotLayoutSync?.();
  }

  /** Mount one exact internal graph node through Comfy's active native renderer. */
  mount(
    target: HTMLElement,
    node: ComfyNode,
    options: NativeNodeCardMountOptions = {},
  ): NativeNodeCardMount {
    let disposed = false;
    const scopedContext = scopeNativeVueMountContext(this.#appContext);
    const headerAccessoryHost = options.headerAccessory
      ? new ComfyVueNodeHeaderAccessoryHost(options.headerAccessory)
      : null;
    const promptTextareaScope = new CubePromptTextareaScope(target);
    const { cube } = options;
    const menu = cube
      ? new NativeCardMenu(target, (event) => this.#openCubeMenu(cube, event))
      : null;
    const shownNodes = [node, ...(options.widgetSources ?? []).map((source) => source.node)];
    const scrollBoundary = new NativeProjectedNodeScrollBoundary();
    const titleBoundary = new NativeProjectedNodeTitleBoundary(
      target,
      options.allowRename !== false,
    );
    const forwardedFields = new ComfyForwardedFieldLists(
      target.ownerDocument,
      this.#runtime,
      scopedContext,
    );
    const storedEdits = new NativeStoredFieldEdits(
      target,
      shownNodes,
      () => forwardedFields.applies,
      this.#recordedChanges,
    );
    const disclosureMotion = new CardDisclosureMotion(target);
    const contentDisclosure = new NativeCardContentDisclosure(target, disclosureMotion);
    const observer = new MutationObserver((records) => {
      if (
        records.every(
          (record) =>
            !target.contains(record.target) ||
            (record.target instanceof Element && record.target.closest('[data-sc-prompt-editor]')),
        )
      )
        return;
      if (!disposed) {
        this.#applyPresentation(
          target,
          node,
          headerAccessoryHost,
          promptTextareaScope,
          collapseHost,
          advancedInputsHost,
          scrollBoundary,
          options,
        );
      }
    });
    let pending: { nodeData: UnknownRecord; widgets: readonly string[] } | null = null;
    // Comfy retains rendered nodeData beyond unmount; its callbacks must not retain this mount.
    const advancedRefresh = revocableCallback(() => renderCard());
    const mounted = (): boolean => !disposed;
    /** Prepare one current native projection for both geometry admission and rendering. */
    const prepareCard = (): { nodeData: UnknownRecord; widgets: readonly string[] } => {
      const nodeData = createCubeFaceNodeData(
        withNativePresentationWidgets(node, () => {
          const data = this.#runtime.extractVueNodeData(node);
          // Comfy's safe widget list is reactive; materialize it while the presentation scope is active.
          return {
            ...data,
            widgets: Array.isArray(data.widgets) ? [...data.widgets] : data.widgets,
          };
        }),
        node,
        advancedRefresh.invoke,
        options.allowCollapse,
      );
      nodeData.widgets = projectNativeWidgetEdits(node, nodeData.widgets, mounted);
      nodeData.sugarcubesEditorWidgets = projectNativeWidgetEdits(
        node,
        nodeData.sugarcubesEditorWidgets,
        mounted,
      );
      for (const source of options.widgetSources ?? []) {
        const ownerData = createCubeFaceNodeData(
          this.#runtime.extractVueNodeData(source.node),
          source.node,
        );
        ownerData.widgets = projectNativeWidgetEdits(source.node, ownerData.widgets, mounted);
        const widget = Array.isArray(ownerData.widgets)
          ? ownerData.widgets.find(
              (value: unknown) => isRecord(value) && value.name === source.name,
            )
          : undefined;
        if (isRecord(widget) && Array.isArray(nodeData.widgets)) {
          nodeData.widgets.push({ ...widget, name: source.targetName });
        }
      }
      // Promoted editor controls can be absent from Comfy's extracted Vue widget list.
      const widgets = [nodeData.widgets, nodeData.sugarcubesEditorWidgets].flatMap(
        (value: unknown) => (Array.isArray(value) ? value : []),
      );
      return {
        nodeData,
        widgets: [
          ...new Set(
            widgets.flatMap((widget: unknown) =>
              isRecord(widget) && typeof widget.name === 'string' ? [widget.name] : [],
            ),
          ),
        ].sort(),
      };
    };
    /** Consume the batch's prepared native data without repeating extraction or geometry reads. */
    const renderCard = (): void => {
      if (disposed) return;
      const { nodeData, widgets } = pending ?? prepareCard();
      pending = null;
      contentDisclosure.reconcile(widgets, () => {
        // Comfy snapshots advanced footer state at setup instead of watching native node changes.
        const vnodeValue = this.#runtime.h(this.#component, {
          nodeData,
          key: comfyAdvancedShown(node),
        });
        if (!isRecord(vnodeValue)) {
          throw new TypeError('Comfy native renderer returned an invalid VNode.');
        }
        vnodeValue.appContext = scopedContext;
        this.#runtime.render(vnodeValue, target);
        menu?.reconcile(shownNodes);
        if (!target.classList.contains('sugarcubes-native-node-card'))
          target.classList.add('sugarcubes-native-node-card');
        if (target.dataset.cubeFaceNative !== 'nodes-2') target.dataset.cubeFaceNative = 'nodes-2';
        // A host that draws fields from its store draws every stored graph field of the node and
        // none of the card's presentation fields: the fields the card leaves out are hidden in
        // the host's list, and each presentation field gets a list of its own.
        const graphFields = nativeGraphWidgets(node).map((widget) => comfyWidgetName(widget));
        const presented = nativePresentationAdditions(node).map(({ widget, beforeField }) => {
          const before = beforeField === null ? -1 : graphFields.indexOf(beforeField);
          return {
            node,
            name: String(comfyWidgetName(widget)),
            targetName: String(comfyWidgetName(widget)),
            presentation: widget,
            // It leads the card when every graph field ahead of it is left out.
            leads:
              before >= 0 &&
              graphFields.slice(0, before).every((name) => !widgets.includes(String(name))),
          };
        });
        forwardedFields.reconcile(
          target,
          [...(options.widgetSources ?? []), ...presented],
          forwardedFieldsLead(node, options.widgetSources ?? []) ||
            presented.some((field) => field.leads),
          graphFields.flatMap((name) =>
            typeof name === 'string' && !widgets.includes(name) ? [name] : [],
          ),
        );
        this.#applyPresentation(
          target,
          node,
          headerAccessoryHost,
          promptTextareaScope,
          collapseHost,
          advancedInputsHost,
          scrollBoundary,
          options,
        );
      });
    };
    const collapseHost = new NativeProjectedNodeCollapse(
      target,
      node,
      renderCard,
      disclosureMotion,
    );
    const advancedInputsHost = new NativeProjectedAdvancedInputs(
      target,
      node,
      renderCard,
      disclosureMotion,
    );
    renderCard();
    const releaseNativeRefresh = subscribeNativeNodeCardRefresh(
      target.ownerDocument,
      shownNodes,
      renderCard,
      () => {
        pending = prepareCard();
        contentDisclosure.prepare(pending.widgets);
      },
    );
    observer.observe(target, { childList: true, subtree: true });

    const mount: NativeNodeCardMount = {
      refresh: renderCard,
      unmount: () => {
        if (disposed) return;
        disposed = true;
        advancedRefresh.revoke();
        pending = null;
        observer.disconnect();
        releaseNativeRefresh();
        storedEdits.dispose();
        target
          .querySelector(COMFY_NODE_CARD)
          ?.dispatchEvent(new Event(NATIVE_NODE_CARD_DISPOSE_EVENT));
        menu?.dispose();
        promptTextareaScope.dispose();
        collapseHost.dispose();
        disclosureMotion.dispose();
        advancedInputsHost.dispose();
        scrollBoundary.dispose();
        titleBoundary.dispose();
        headerAccessoryHost?.dispose();
        forwardedFields.dispose();
        this.#runtime.render(null, target);
        this.#mounts.delete(mount);
      },
    };
    this.#mounts.add(mount);
    return mount;
  }

  /** Unmount every card created by this renderer instance. */
  dispose(): void {
    for (const mount of [...this.#mounts]) mount.unmount();
  }

  /** Apply the narrow Cube-face mode to Comfy-owned component roots. */
  #applyPresentation(
    target: HTMLElement,
    node: ComfyNode,
    headerAccessoryHost: ComfyVueNodeHeaderAccessoryHost | null,
    promptTextareaScope: CubePromptTextareaScope,
    collapseHost: NativeProjectedNodeCollapse,
    advancedInputsHost: NativeProjectedAdvancedInputs,
    scrollBoundary: NativeProjectedNodeScrollBoundary,
    options: NativeNodeCardMountOptions,
  ): void {
    const nativeRoot = target.querySelector<HTMLElement>(COMFY_NODE_CARD);
    const forwardedPresented =
      options.widgetSources?.some((source) =>
        comfyNodeWidgets(source.node)?.some(
          (widget) => comfyWidgetName(widget) === source.name && isNativeWidgetPresented(widget),
        ),
      ) ?? false;
    const hasPresented = cubeFaceNodeHasPresentedWidgets(node) || forwardedPresented;
    if (nativeRoot) {
      if (options.presentationGeometry) {
        // Comfy's shared ResizeObserver keys canonical geometry by these attributes.
        // Presentation cards retain their native callbacks but must never write graph bounds.
        const identity = comfyNodeIdText(node);
        if (nativeRoot.dataset.presentationNodeId !== identity)
          nativeRoot.dataset.presentationNodeId = identity;
        nativeRoot.removeAttribute(COMFY_NODE_ID_ATTRIBUTE);
        for (const grid of nativeRoot.querySelectorAll(COMFY_WIDGET_GRID_ID_SELECTOR)) {
          grid.removeAttribute(COMFY_WIDGET_GRID_ID_ATTRIBUTE);
        }
      }
      if (nativeRoot.dataset.cubeFacePresentation !== 'true')
        nativeRoot.dataset.cubeFacePresentation = 'true';
      for (const handle of comfyCardResizeHandles(nativeRoot)) {
        if (!handle.hidden) handle.hidden = true;
      }
      collapseHost.reconcile(
        nativeRoot,
        options.allowCollapse === false ? false : forwardedPresented ? true : undefined,
      );
      if (optionalNativeSubgraphFlag(node)) {
        hideNativeSubgraphIcon(nativeRoot);
        hideNativeSubgraphFooter(nativeRoot);
      }
      headerAccessoryHost?.reconcile(nativeRoot, node);
    }

    const targetRecord: UnknownRecord = isRecord(target) ? target : {};
    annotateNativeBypassBadge(mountedVueTree(targetRecord), nativeRoot);
    for (const componentName of [comfyVueComponent.nodeSlots, comfyVueComponent.nodeBadges]) {
      const vnode = findVueComponent(mountedVueTree(targetRecord), componentName);
      const element = resolveVueComponentElement(vnode);
      if (element) hideComponentRoot(element);
    }
    const footerVNode = findVueComponent(
      mountedVueTree(targetRecord),
      comfyVueComponent.nodeFooter,
    );
    const footerRoot = resolveVueComponentElement(footerVNode);
    if (footerRoot) {
      advancedInputsHost.reconcile(footerRoot);
      if (!footerRoot.hidden) this.#isolateInteractiveRoot(footerRoot);
    }
    if (
      nativeRoot &&
      (!options.preserveNativeBody ||
        cubeFaceNodeHasVisibleWidgets(node) ||
        (options.widgetSources?.length ?? 0) > 0 ||
        nativeRoot.dataset.cubeFaceBody)
    )
      reconcileNativeBody(nativeRoot, hasPresented);
    promptTextareaScope.reconcile(node, options.widgetSources);

    const widgetsVNode = findVueComponent(
      mountedVueTree(targetRecord),
      comfyVueComponent.nodeWidgets,
    );
    const widgetsRoot = resolveVueComponentElement(widgetsVNode);
    if (widgetsRoot) this.#isolateInteractiveRoot(widgetsRoot);
    scrollBoundary.reconcile(
      nativeRoot,
      [widgetsRoot, footerRoot?.hidden ? null : footerRoot].filter(
        (element): element is HTMLElement => element instanceof HTMLElement,
      ),
    );
  }

  /**
   * Keep embedded controls from initiating the projected native node's drag behavior. A right-click
   * goes on to the card, whose own menu answers wherever a field has none.
   */
  #isolateInteractiveRoot(root: HTMLElement): void {
    if (this.#interactiveRoots.has(root)) return;
    const stopAtControl = (event: Event): void => event.stopPropagation();
    root.addEventListener('pointerdown', stopAtControl);
    root.addEventListener('mousedown', stopAtControl);
    this.#interactiveRoots.add(root);
  }
}

/** Expose a callback whose target can be released while host-retained holders keep the invoker. */
function revocableCallback(callback: () => void): { invoke: () => void; revoke: () => void } {
  const holder: { callback: (() => void) | null } = { callback };
  return {
    invoke: () => holder.callback?.(),
    revoke: () => {
      holder.callback = null;
    },
  };
}

/** Identify the native header's bypass badge while leaving custom and pricing badges intact. */
function annotateNativeBypassBadge(vnode: unknown, nativeRoot: HTMLElement | null): void {
  const header = findVueComponent(vnode, comfyVueComponent.nodeHeader);
  for (const badge of findVueComponents(header, comfyVueComponent.nodeBadge)) {
    const component = mountedVueComponent(badge);
    const props = mountedVueProps(component);
    const element = resolveVueComponentElement(badge);
    if (!element || element.closest(COMFY_NODE_CARD) !== nativeRoot) continue;
    if (props.cssIcon === 'icon-[lucide--redo-dot]') {
      if (!element.hasAttribute('data-masonry-bypass-badge'))
        element.dataset.masonryBypassBadge = '';
    } else delete element.dataset.masonryBypassBadge;
  }
}

/** Remove the native body when Cube-face policy leaves only the title row. */
function reconcileNativeBody(nativeRoot: HTMLElement, hasPresented: boolean): void {
  const body = nativeRoot.querySelector<HTMLElement>(COMFY_CARD_FIELDS.body);
  if (!body) return;
  const headerOnly = !hasPresented;
  const wasHeaderOnly = nativeRoot.dataset.cubeFaceBody === 'header-only';
  if (headerOnly) {
    if (!wasHeaderOnly) nativeRoot.dataset.cubeFaceBody = 'header-only';
    hideComponentRoot(body);
    return;
  }
  if (!wasHeaderOnly) return;
  delete nativeRoot.dataset.cubeFaceBody;
  body.hidden = false;
  body.style.removeProperty('display');
}

/** Hide Comfy's subgraph action footer while retaining the complete native card above it. */
function hideNativeSubgraphFooter(nativeRoot: HTMLElement): void {
  const testIdButton = nativeRoot.querySelector<HTMLElement>(COMFY_CARD_ACTIONS.enterSubgraph);
  const footer =
    (testIdButton && comfyCardChinOf(testIdButton)) ??
    nativeRoot.querySelector<HTMLElement>(':scope > .isolate.-z-1.-mt-5');
  if (footer) hideComponentRoot(footer);
}

/** Hide the native subgraph glyph from one projected Cube-face card header. */
function hideNativeSubgraphIcon(nativeRoot: HTMLElement): void {
  for (const element of nativeRoot.querySelectorAll<HTMLElement>('*')) {
    if (element.classList.contains('icon-[comfy--workflow]')) hideComponentRoot(element);
  }
}

/** Hide one Comfy-owned presentation root without replacing its renderer. */
function hideComponentRoot(element: HTMLElement): void {
  if (!element.hidden) element.hidden = true;
  if (
    element.style.display !== 'none' ||
    element.style.getPropertyPriority('display') !== 'important'
  )
    element.style.setProperty('display', 'none', 'important');
}

/** Whether a forwarded field stands in for the first field the node lists. */
function forwardedFieldsLead(
  node: ComfyNode,
  sources: readonly { readonly targetName: string }[],
): boolean {
  const first = comfyNodeWidgets(node)?.[0];
  return (
    first !== undefined && sources.some((source) => source.targetName === comfyWidgetName(first))
  );
}
